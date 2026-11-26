"""产品逻辑大重构（后端 P0/P1/P2）核心回归测试。"""
from datetime import datetime, timezone

import pytest

from app.models.evidence import EvidencePackage
from app.models.project import Project
from app.models.report import ProjectReportEnvelope
from app.models.task import Task
from app.models.tree import NodeAssignment, TreeNode
from app.services.evidence_judge import RuleBasedEvidenceJudge
from app.services.evidence_service import (
    ProgressConflictError,
    adopt_evidence_package,
    save_upload_file,
    submit_evidence,
)
from app.services.progress_service import append_progress
from app.services.project_service import ProjectService


@pytest.mark.asyncio
async def test_manual_project_task_is_editable_and_assignee_can_complete(
    async_client, seed_ids
):
    """P0-07 & P0-08: 手建项目待办默认非只读；PM 派给成员后，成员能直接完成且不 404。"""
    pid = seed_ids["project_id"]
    member_id = seed_ids["member_user_id"]

    # PM 不传 linked_readonly 创建普通项目待办并派给 member
    created = await async_client.post(
        "/api/v1/tasks",
        headers=seed_ids["pm_headers"],
        json={
            "title": "手建协作待办",
            "origin": "project_link",
            "project_id": pid,
            "assignee_user_ids": [member_id],
        },
    )
    assert created.status_code == 201, created.text
    task_data = created.json()["data"]
    assert task_data["linked_readonly"] is False
    task_id = task_data["id"]

    # 受派成员直接更新并完成该任务
    upd = await async_client.put(
        f"/api/v1/tasks/{task_id}",
        headers=seed_ids["member_headers"],
        json={"description": "成员跟进中", "category_id": None},
    )
    assert upd.status_code == 200, upd.text

    done = await async_client.patch(
        f"/api/v1/tasks/{task_id}/complete",
        headers=seed_ids["member_headers"],
        json={},
    )
    assert done.status_code == 200, done.text
    assert done.json()["data"]["status"] == 2


@pytest.mark.asyncio
async def test_readonly_projection_blocks_delete_and_syncs_on_progress(
    async_client, seed_ids, db_session
):
    """P0-09: 人轴投影任务不可单删或批删；节点进度写完成时同步回写投影任务状态。"""
    pid = seed_ids["project_id"]
    cid = seed_ids["company_id"]
    nid = seed_ids["node_id"]

    created = await async_client.post(
        "/api/v1/tasks",
        headers=seed_ids["pm_headers"],
        json={
            "title": "人轴投影待办",
            "origin": "project_link",
            "project_id": pid,
            "project_node_id": nid,
            "linked_readonly": True,
        },
    )
    assert created.status_code == 201, created.text
    tid = created.json()["data"]["id"]

    # 单删和批删均应拦截/跳过
    d1 = await async_client.delete(
        f"/api/v1/tasks/{tid}", headers=seed_ids["pm_headers"]
    )
    assert d1.status_code == 403, d1.text

    d2 = await async_client.request(
        "DELETE",
        "/api/v1/tasks/batch",
        headers=seed_ids["pm_headers"],
        json={"task_ids": [tid]},
    )
    assert d2.status_code == 200, d2.text
    assert d2.json()["data"]["deleted_count"] == 0
    assert tid in d2.json()["data"]["skipped_task_ids"]

    # 写入节点正式完成进度 -> 投影任务自动同步为已完成
    await append_progress(
        db_session,
        company_id=cid,
        project_id=pid,
        node_id=nid,
        event_type="set_status",
        source="manual_review",
        after_json={"template": "work_item", "status": "done", "percent": 100},
        actor_user_id=seed_ids["pm_user_id"],
    )
    await db_session.commit()
    task_row = await db_session.get(Task, tid)
    assert task_row is not None
    assert task_row.status == Task.STATUS_DONE


@pytest.mark.asyncio
async def test_create_project_initializes_root_channel_and_onboarding(
    async_client, seed_ids
):
    """P0-01 & P0-02: HTTP 新建项目自动激活并初始化 PM 终责根、频道与 6 步事实引导。"""
    cid = seed_ids["company_id"]
    r = await async_client.post(
        "/api/v1/projects",
        headers=seed_ids["org_leader_headers"],
        json={"company_id": cid, "name": "引导测试项目"},
    )
    assert r.status_code == 200, r.text
    proj = r.json()["data"]
    assert proj["status"] == "active"
    pid = proj["id"]

    # 人轴已有终责根节点
    tree = await async_client.get(
        f"/api/v1/projects/{pid}/tree", headers=seed_ids["org_leader_headers"]
    )
    assert tree.status_code == 200, tree.text
    assert len(tree.json()["data"]["nodes"]) == 1

    # 引导状态初始 has_task=False，建第一条待办后自动变 True
    ob1 = await async_client.get(
        f"/api/v1/projects/{pid}/onboarding", headers=seed_ids["org_leader_headers"]
    )
    assert ob1.status_code == 200, ob1.text
    d1 = ob1.json()["data"]
    assert d1["has_pm_root"] is True
    assert d1["has_task"] is False

    t = await async_client.post(
        "/api/v1/tasks",
        headers=seed_ids["org_leader_headers"],
        json={"title": "第一条项目待办", "origin": "project_link", "project_id": pid},
    )
    assert t.status_code == 201, t.text

    ob2 = await async_client.get(
        f"/api/v1/projects/{pid}/onboarding", headers=seed_ids["org_leader_headers"]
    )
    assert ob2.status_code == 200
    assert ob2.json()["data"]["has_task"] is True


@pytest.mark.asyncio
async def test_evidence_download_and_progress_regression_guard(
    async_client, seed_ids, db_session
):
    """P0-13 & P0-14: 材料原件鉴权下载可用；晚审旧材料触发 409 防倒退，传 force_overwrite 可覆盖。"""
    cid = seed_ids["company_id"]
    pid = seed_ids["project_id"]
    nid = seed_ids["node_id"]
    node = await db_session.get(TreeNode, nid)
    node.progress_json = {"template": "work_item", "status": "in_progress", "percent": 20}
    await db_session.flush()

    ef = await save_upload_file(
        db_session,
        user_id=seed_ids["member_user_id"],
        filename="验收单.txt",
        content=b"hello evidence",
        mime_type="text/plain",
        company_id=cid,
        project_id=pid,
    )
    pkg, _job = await submit_evidence(
        db_session,
        node=node,
        user_id=seed_ids["member_user_id"],
        summary_text="完成了 40%",
        structured={"percent": 40, "status": "in_progress"},
        links=[],
        file_ids=[ef.id],
    )
    pkg.status = "pending_review"
    pkg.judge_result_json = {
        "decision": "adopted",
        "reason": "规则判定",
        "base_record_id": None,
        "progress_after": {"template": "work_item", "status": "in_progress", "percent": 40},
    }
    # 随后节点推进到了 80%
    await append_progress(
        db_session,
        company_id=cid,
        project_id=pid,
        node_id=nid,
        event_type="set_status",
        source="manual_review",
        after_json={"template": "work_item", "status": "in_progress", "percent": 80},
        actor_user_id=seed_ids["pm_user_id"],
    )
    await db_session.commit()

    # 1. 下载原件
    dl = await async_client.get(
        f"/api/v1/evidence/files/{ef.id}/download", headers=seed_ids["pm_headers"]
    )
    assert dl.status_code == 200, dl.text
    assert dl.content == b"hello evidence"

    # 2. 晚审 40% 旧材料 -> 409 拒绝倒退
    rev_conflict = await async_client.post(
        f"/api/v1/evidence/{pkg.id}/review",
        headers=seed_ids["pm_headers"],
        json={"decision": "adopted"},
    )
    assert rev_conflict.status_code == 409, rev_conflict.text

    # 3. 显式 force_overwrite=True 可采纳
    rev_force = await async_client.post(
        f"/api/v1/evidence/{pkg.id}/review",
        headers=seed_ids["pm_headers"],
        json={"decision": "adopted", "force_overwrite": True},
    )
    assert rev_force.status_code == 200, rev_force.text


def test_rule_judge_milestone_negation_not_reached():
    """P0-17: 里程碑正文写“验收未完成”绝不能被判为 reached。"""
    class _Pkg:
        summary_text = "本次验收未完成，仍有两项待整改"
        structured_json = {}
        links_json = []

    res = RuleBasedEvidenceJudge().judge(
        package=_Pkg(),
        node_progress={"template": "milestone", "status": "not_started"},
        files_count=1,
    )
    assert res.progress_after["status"] == "at_risk"


@pytest.mark.asyncio
async def test_login_methods_cannot_disable_all_and_continuous_agent_session(
    async_client, seed_ids
):
    """P0-06 & P1-18: 不能关闭全部登录方式；AI 对话传 session_id 可复用会话并查询历史。"""
    cid = seed_ids["company_id"]
    pid = seed_ids["project_id"]

    bad_lm = await async_client.patch(
        f"/api/v1/companies/{cid}/login-methods",
        headers=seed_ids["super_admin_headers"],
        json={
            "password": False,
            "email_code": False,
            "sms_code": False,
            "dingtalk": False,
            "oidc": False,
        },
    )
    assert bad_lm.status_code == 422, bad_lm.text

    c1 = await async_client.post(
        "/api/v1/agents/chat",
        headers=seed_ids["member_headers"],
        json={"company_id": cid, "project_id": pid, "message": "第一句讨论方案细节"},
    )
    assert c1.status_code == 200, c1.text
    sid = c1.json()["data"]["session_id"]

    c2 = await async_client.post(
        "/api/v1/agents/chat",
        headers=seed_ids["member_headers"],
        json={
            "company_id": cid,
            "project_id": pid,
            "session_id": sid,
            "message": "继续追问刚才那个方案",
        },
    )
    assert c2.status_code == 200, c2.text
    assert c2.json()["data"]["session_id"] == sid

    hist = await async_client.get(
        f"/api/v1/agents/sessions/{sid}/messages", headers=seed_ids["member_headers"]
    )
    assert hist.status_code == 200, hist.text
    assert len(hist.json()["data"]["items"]) >= 4


@pytest.mark.asyncio
async def test_recurring_task_continues_past_second_generation_and_local_reschedule(
    async_client, seed_ids
):
    """P1-03: 重复任务完成第 2 期仍继续生成第 3 期；东八区清晨任务批量顺延不跨天。"""
    c = await async_client.post(
        "/api/v1/tasks",
        headers=seed_ids["member_headers"],
        json={
            "title": "每日站会",
            "due_date": "2026-06-01T06:00:00+08:00",
            "is_recurring": True,
            "recurrence_rule": "daily",
        },
    )
    assert c.status_code == 201, c.text
    t1_id = c.json()["data"]["id"]

    r1 = await async_client.patch(
        f"/api/v1/tasks/{t1_id}/complete",
        headers=seed_ids["member_headers"],
        json={},
    )
    assert r1.status_code == 200, r1.text
    t2 = r1.json()["data"]["next_instance"]
    assert t2 is not None and t2["is_recurring"] is True

    r2 = await async_client.patch(
        f"/api/v1/tasks/{t2['id']}/complete",
        headers=seed_ids["member_headers"],
        json={},
    )
    assert r2.status_code == 200, r2.text
    t3 = r2.json()["data"]["next_instance"]
    assert t3 is not None and t3["due_date"].startswith("2026-06-02T22:00:00")

    # 批量顺延东八区清晨 06:00 任务到 2026-06-10 -> UTC 应为 2026-06-09T22:00:00Z（即东八区 6月10日 06:00）
    rs = await async_client.patch(
        "/api/v1/tasks/batch/reschedule",
        headers=seed_ids["member_headers"],
        json={"task_ids": [t3["id"]], "due_date": "2026-06-10", "tz_offset_minutes": 480},
    )
    assert rs.status_code == 200, rs.text
    got = await async_client.get(
        f"/api/v1/tasks/{t3['id']}", headers=seed_ids["member_headers"]
    )
    assert got.json()["data"]["due_date"].startswith("2026-06-09T22:00:00")


@pytest.mark.asyncio
async def test_assign_pm_transfers_axis_root_and_newcomer_can_contact_pm(
    async_client, seed_ids, db_session
):
    """P0-18 & P0-11: 移交 PM 同步移交终责根节点主责；未挂人轴新人默认可联系 PM。"""
    from sqlalchemy import select
    from app.models.company import CompanyMembership
    from app.models.user import User
    from app.services.work_contacts import allowed_work_contacts
    from app.core.security import get_password_hash

    cid = seed_ids["company_id"]
    # 创建新项目（自动建终责根 + 频道 + 智能体绑定）
    r = await async_client.post(
        "/api/v1/projects",
        headers=seed_ids["org_leader_headers"],
        json={"company_id": cid, "name": "交接测试项目"},
    )
    assert r.status_code == 200, r.text
    pid = r.json()["data"]["id"]

    # 拉入新成员（不挂人轴），应能联系到当前 PM
    newcomer = User(
        username="newcomer_u",
        email="newcomer_u@example.com",
        password_hash=get_password_hash("password123"),
        nickname="新人甲",
        is_active=True,
    )
    db_session.add(newcomer)
    await db_session.flush()
    db_session.add(
        CompanyMembership(
            company_id=cid,
            user_id=newcomer.id,
            status="active",
            employment_status="active",
        )
    )
    await db_session.flush()
    psvc = ProjectService()
    proj = await db_session.get(Project, pid)
    await psvc.pull_member(db_session, proj, newcomer.id)
    await db_session.commit()

    contacts = await allowed_work_contacts(db_session, cid, newcomer.id, project_id=pid)
    assert seed_ids["admin_user_id"] in contacts

    # 移交 PM 给 member_user -> 原 admin 的终责根主责自动交接给 member_user
    await psvc.assign_pm(db_session, proj, seed_ids["member_user_id"])
    await db_session.commit()

    root = (
        await db_session.execute(
            select(TreeNode).where(
                TreeNode.project_id == pid,
                TreeNode.parent_id.is_(None),
                TreeNode.is_deleted.is_(False),
            )
        )
    ).scalar_one()
    primaries = (
        await db_session.execute(
            select(NodeAssignment.user_id).where(
                NodeAssignment.node_id == root.id,
                NodeAssignment.role_key == "primary",
            )
        )
    ).scalars().all()
    assert seed_ids["member_user_id"] in primaries
    assert seed_ids["admin_user_id"] not in primaries


@pytest.mark.asyncio
async def test_report_return_resubmit_conflict_and_publish_gate_for_leadership(
    async_client, seed_ids, db_session
):
    """P0-19/20/21 & P1-16: 退回变 revision_required 退出汇总并支持原件重提；重复提交不同正文 409；未发布汇总不进领导摘要。"""
    from app.services.hierarchical_reporting import (
        aggregate_leadership_report,
        aggregate_project_report,
        bind_project_agents,
    )

    cid = seed_ids["company_id"]
    pid = seed_ids["project_id"]
    bindings = await bind_project_agents(
        db_session, project_id=pid, company_id=cid, actor_user_id=seed_ids["pm_user_id"]
    )
    await db_session.commit()
    member_binding = next(b for b in bindings if b.user_id == seed_ids["member_user_id"])
    pm_binding = next(b for b in bindings if b.user_id == seed_ids["pm_user_id"])

    # PM 使用 project 角色绑定也能提交个人汇报
    pm_sub = await async_client.post(
        f"/api/v1/projects/{pid}/agent-reports",
        headers=seed_ids["pm_headers"],
        json={"binding_id": pm_binding.id, "summary": "PM 本周个人进展"},
    )
    assert pm_sub.status_code == 200, pm_sub.text

    # 成员提交汇报
    sub = await async_client.post(
        f"/api/v1/projects/{pid}/agent-reports",
        headers=seed_ids["member_headers"],
        json={"binding_id": member_binding.id, "summary": "初版进展"},
    )
    assert sub.status_code == 200, sub.text
    rid = sub.json()["data"]["id"]

    # 已提交状态用不同正文再次提交 -> 409 冲突
    dup = await async_client.post(
        f"/api/v1/reports/{rid}/submit",
        headers=seed_ids["member_headers"],
        json={"summary": "覆盖成别的正文"},
    )
    assert dup.status_code == 409, dup.text

    # PM 退回修改 -> 状态切 revision_required
    rev = await async_client.post(
        f"/api/v1/reports/{rid}/review",
        headers=seed_ids["pm_headers"],
        json={"decision": "returned", "comment": "请补充具体完成率"},
    )
    assert rev.status_code == 200, rev.text
    assert rev.json()["data"]["status"] == "revision_required"

    # 退回后成员在原件上修订并重提 -> 回到 submitted
    resub = await async_client.post(
        f"/api/v1/reports/{rid}/submit",
        headers=seed_ids["member_headers"],
        json={"summary": "已补充完成率 85%"},
    )
    assert resub.status_code == 200, resub.text
    assert resub.json()["data"]["status"] == "submitted"

    # 项目汇总生成（未发布状态）-> 企业领导摘要拒绝直接读取未发布汇总
    env = await aggregate_project_report(
        db_session, project_id=pid, actor_user_id=seed_ids["pm_user_id"]
    )
    await db_session.commit()
    with pytest.raises(ValueError, match="project_envelopes_empty"):
        await aggregate_leadership_report(
            db_session, company_id=cid, leader_user_id=seed_ids["admin_user_id"]
        )

    # PM 正式发布后 -> 企业领导摘要成功取材
    pub = await async_client.post(
        f"/api/v1/projects/{pid}/report-summaries/{env.id}/publish",
        headers=seed_ids["pm_headers"],
    )
    assert pub.status_code == 200, pub.text
    db_session.expire_all()
    lead = await aggregate_leadership_report(
        db_session, company_id=cid, leader_user_id=seed_ids["admin_user_id"]
    )
    assert pid in (lead.payload_json or {}).get("project_ids", [])


@pytest.mark.asyncio
async def test_delegation_expired_status_and_chinese_account_delete_via_email_code(
    async_client, seed_ids, db_session
):
    """P1-14 & P0-06: 过期委托实时标 expired；支持「注销」+ 邮箱验证码注销无密码账号。"""
    from datetime import timedelta
    from app.models.delegation import DelegationGrant
    from app.models.user import User
    from app.services.verification import send_code
    from app.core.security import create_access_token

    cid = seed_ids["company_id"]
    pid = seed_ids["project_id"]
    expired_grant = DelegationGrant(
        company_id=cid,
        project_id=pid,
        grantor_user_id=seed_ids["pm_user_id"],
        grantee_user_id=seed_ids["member_user_id"],
        actions_json=["review.confirm"],
        status="active",
        valid_to=datetime.now(timezone.utc) - timedelta(hours=2),
    )
    db_session.add(expired_grant)
    await db_session.commit()

    ls = await async_client.get(
        f"/api/v1/delegations?company_id={cid}&project_id={pid}",
        headers=seed_ids["pm_headers"],
    )
    assert ls.status_code == 200, ls.text
    found = next(i for i in ls.json()["data"]["items"] if i["id"] == expired_grant.id)
    assert found["status"] == "expired"
    assert found["is_expired"] is True

    # 无密码邮箱验证码注销账号（使用中文确认词「注销」）
    pwless = User(
        username="pwless_del",
        email="pwless_del@example.com",
        password_hash=None,
        nickname="免密用户",
        is_active=True,
    )
    db_session.add(pwless)
    await db_session.flush()
    res = await send_code(
        db_session,
        channel="email",
        target=pwless.email,
        purpose="delete_account",
    )
    await db_session.commit()
    token = create_access_token(data={"sub": pwless.id})
    del_resp = await async_client.post(
        "/api/v1/users/me/delete",
        headers={"Authorization": f"Bearer {token}"},
        json={"confirmation": "注销", "email_code": res.get("dev_code") or ""},
    )
    assert del_resp.status_code == 200, del_resp.text
    assert del_resp.json()["data"]["deleted"] is True


def test_reminder_in_app_delivery_and_deleted_task_stops_rescan():
    """P0-10: 站内提醒写入收件箱且幂等；已删任务提醒标 is_sent=True 停止死循环重扫。"""
    from datetime import timedelta
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from app.db.base import Base
    import app.models  # noqa: F401
    from app.models.category import Category
    from app.models.notify import CollabInboxMessage
    from app.models.reminder import Reminder
    from app.models.user import User
    from app.services.reminder_service import ReminderService

    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine)
    with SessionLocal() as db:
        u = User(username="rem_u", email="rem_u@example.com", is_active=True)
        db.add(u)
        db.flush()
        cat = Category(user_id=u.id, name="默认", is_default=True)
        db.add(cat)
        db.flush()
        t_live = Task(user_id=u.id, category_id=cat.id, title="待办提醒测试")
        t_del = Task(user_id=u.id, category_id=cat.id, title="已删待办", is_deleted=True)
        db.add_all([t_live, t_del])
        db.flush()
        past = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(minutes=5)
        r_live = Reminder(task_id=t_live.id, user_id=u.id, remind_at=past, notify_channels="in_app")
        r_del = Reminder(task_id=t_del.id, user_id=u.id, remind_at=past, notify_channels="in_app")
        db.add_all([r_live, r_del])
        db.commit()

        sent = ReminderService.check_and_send_reminders(db)
        assert len(sent) == 1
        assert sent[0]["task_id"] == t_live.id
        db.refresh(r_del)
        assert r_del.is_sent is True
        assert r_del.last_error
        inbox_rows = db.query(CollabInboxMessage).filter(
            CollabInboxMessage.user_id == u.id,
            CollabInboxMessage.template_key == "task.reminder",
        ).all()
        assert len(inbox_rows) == 1
        assert inbox_rows[0].payload_json.get("task_id") == t_live.id


@pytest.mark.asyncio
async def test_pm_project_scope_tasks_and_org_leader_directory_access_mode(
    async_client, seed_ids, db_session
):
    """P1-04 & P1-06: PM 可查本项目全量任务（含成员自建）；组织领导在项目目录看到未加入项目的 directory_only 标记。"""
    from app.models.company import CompanyMembership
    from app.models.user import User
    from app.core.security import create_access_token, get_password_hash

    cid = seed_ids["company_id"]
    pid = seed_ids["project_id"]

    # 成员在项目内自建一条只指派给自己的任务
    created = await async_client.post(
        "/api/v1/tasks",
        headers=seed_ids["member_headers"],
        json={
            "title": "成员自建项目待办",
            "origin": "project_link",
            "project_id": pid,
            "assignee_user_ids": [seed_ids["member_user_id"]],
        },
    )
    assert created.status_code == 201, created.text
    tid = created.json()["data"]["id"]

    # PM 传 project_id + scope=project 可见该任务（解决 PM 工作台误报 0 逾期）
    pm_list = await async_client.get(
        f"/api/v1/tasks?project_id={pid}&scope=project",
        headers=seed_ids["pm_headers"],
    )
    assert pm_list.status_code == 200, pm_list.text
    assert tid in [item["id"] for item in pm_list.json()["data"]["items"]]

    # 普通非超管组织领导（未加入该项目）看公司项目列表 -> can_enter=False, access_mode=directory_only
    org_leader = User(
        username="org_leader_only",
        email="org_leader_only@example.com",
        password_hash=get_password_hash("password123"),
        nickname="部门总监",
        is_active=True,
    )
    db_session.add(org_leader)
    await db_session.flush()
    db_session.add(
        CompanyMembership(
            company_id=cid,
            user_id=org_leader.id,
            status="active",
            is_super_admin=False,
            is_org_leader=True,
            employment_status="active",
        )
    )
    await db_session.commit()

    token = create_access_token(data={"sub": org_leader.id})
    proj_list = await async_client.get(
        f"/api/v1/projects?company_id={cid}&as_admin=true",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert proj_list.status_code == 200, proj_list.text
    item = next(p for p in proj_list.json()["data"]["items"] if p["id"] == pid)
    assert item["can_enter"] is False
    assert item["access_mode"] == "directory_only"


@pytest.mark.asyncio
async def test_trash_purge_empty_wiki_draft_crud_and_onboarding_dual_keys(
    async_client, seed_ids, db_session
):
    """三端联调补强：回收站永久删除/清空、Wiki 草稿编辑/删除、引导接口兼容 Web/APP 双端键名。"""
    from app.models.wiki import ProjectWikiEntry
    from app.services.project_wiki import DRAFT

    cid = seed_ids["company_id"]
    pid = seed_ids["project_id"]

    # 1. 引导接口兼容 Web（has_member/has_root/has_responsibility/has_reviewed_evidence）与 APP 键名
    ob = await async_client.get(
        f"/api/v1/projects/{pid}/onboarding", headers=seed_ids["pm_headers"]
    )
    assert ob.status_code == 200, ob.text
    ob_data = ob.json()["data"]
    for key in (
        "has_task",
        "has_teammate",
        "has_member",
        "has_pm_root",
        "has_root",
        "has_axis_delegation",
        "has_responsibility",
        "has_adopted_evidence",
        "has_reviewed_evidence",
        "has_published_report",
        "has_knowledge",
    ):
        assert isinstance(ob_data["steps"][key], bool)
        assert isinstance(ob_data[key], bool)

    # 2. 回收站单删与清空
    t1 = (
        await async_client.post(
            "/api/v1/tasks",
            headers=seed_ids["member_headers"],
            json={"title": "回收站测试1"},
        )
    ).json()["data"]["id"]
    t2 = (
        await async_client.post(
            "/api/v1/tasks",
            headers=seed_ids["member_headers"],
            json={"title": "回收站测试2"},
        )
    ).json()["data"]["id"]
    assert (await async_client.delete(f"/api/v1/tasks/{t1}", headers=seed_ids["member_headers"])).status_code == 200
    assert (await async_client.delete(f"/api/v1/tasks/{t2}", headers=seed_ids["member_headers"])).status_code == 200

    p1 = await async_client.delete(
        f"/api/v1/tasks/trash/{t1}", headers=seed_ids["member_headers"]
    )
    assert p1.status_code == 200, p1.text
    pe = await async_client.delete(
        "/api/v1/tasks/trash", headers=seed_ids["member_headers"]
    )
    assert pe.status_code == 200, pe.text
    assert pe.json()["data"]["deleted_count"] == 1

    # 3. Wiki 草稿编辑与删除
    draft = ProjectWikiEntry(
        company_id=cid,
        project_id=pid,
        title="初稿标题",
        body_text="初稿内容",
        source=DRAFT,
        created_by=seed_ids["member_user_id"],
    )
    db_session.add(draft)
    await db_session.commit()

    upd = await async_client.patch(
        f"/api/v1/projects/{pid}/llm-wiki/drafts/{draft.id}",
        headers=seed_ids["member_headers"],
        json={"title": "修订标题", "body_text": "修订正文"},
    )
    assert upd.status_code == 200, upd.text
    assert upd.json()["data"]["title"] == "修订标题"

    rem = await async_client.delete(
        f"/api/v1/projects/{pid}/llm-wiki/drafts/{draft.id}",
        headers=seed_ids["member_headers"],
    )
    assert rem.status_code == 200, rem.text
    assert rem.json()["data"]["deleted"] is True
