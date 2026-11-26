import logging
from typing import List, Optional, Dict, Any
from datetime import datetime, timezone, timedelta
from sqlalchemy.orm import Session
import json

from app.core.config import settings

logger = logging.getLogger(__name__)
from app.models.reminder import Reminder
from app.models.task import Task
from app.models.user import User


class ReminderService:
    """Service for reminder-related business logic."""

    # 全渠道失败时的重试上限；超过则标记结束，不再无限重扫
    MAX_SEND_ATTEMPTS = 5

    # 提醒方式配置
    CHANNEL_CONFIG = {
        "in_app": {"name": "站内通知", "icon": "🔔"},
        "web_push": {"name": "浏览器推送", "icon": "🌐"},
        "web_popup": {"name": "网页弹窗", "icon": "🌐"},
        "email": {"name": "邮件", "icon": "📧"},
        "sms": {"name": "短信", "icon": "📱"},
        "desktop": {"name": "桌面弹窗", "icon": "💻"},
        "alarm": {"name": "闹钟提醒", "icon": "⏰"},
        "wx": {"name": "微信", "icon": "💬"},
        "wechat": {"name": "微信", "icon": "💬"},
        "app": {"name": "手机APP", "icon": "📲"},
    }

    @staticmethod
    def _ensure_in_app_inbox_message(
        db: Session, *, user: User, task: Task, reminder: Reminder
    ) -> bool:
        """写入一条站内提醒（供 APP/网页消息收件箱展示，幂等防重）。"""
        from app.models.company import CompanyMembership
        from app.models.notify import CollabInboxMessage

        company_id = task.company_id
        if company_id is None:
            m = (
                db.query(CompanyMembership.company_id)
                .filter(
                    CompanyMembership.user_id == user.id,
                    CompanyMembership.status == "active",
                )
                .order_by(CompanyMembership.id.asc())
                .first()
            )
            company_id = int(m[0]) if m else 0

        existing = (
            db.query(CollabInboxMessage.id)
            .filter(
                CollabInboxMessage.user_id == user.id,
                CollabInboxMessage.template_key == "task.reminder",
                CollabInboxMessage.body_text == f"任务「{task.title}」即将到期，请及时处理。",
            )
            .order_by(CollabInboxMessage.id.desc())
            .first()
        )
        # 若此前同一提醒已写过（检查 payload 中 reminder_id），避免重复写入
        if existing is not None:
            row = db.query(CollabInboxMessage).filter(CollabInboxMessage.id == existing[0]).first()
            if row and isinstance(row.payload_json, dict) and row.payload_json.get("reminder_id") == reminder.id:
                return True

        db.add(
            CollabInboxMessage(
                company_id=company_id,
                user_id=user.id,
                template_key="task.reminder",
                payload_json={
                    "reminder_id": reminder.id,
                    "task_id": task.id,
                    "project_id": task.project_id,
                    "title": task.title,
                    "due_date": task.due_date.isoformat() if task.due_date else None,
                },
                body_text=f"任务「{task.title}」即将到期，请及时处理。",
                is_read=False,
                recipient_user_ids=[user.id],
                attachments_json=[],
                requires_reply=False,
            )
        )
        return True

    @staticmethod
    def check_and_send_reminders(db: Session, now: Optional[datetime] = None) -> List[Dict[str, Any]]:
        """Check pending reminders and send them.

        Returns list of reminder info that were sent.
        """
        # SQLite 存储为无时区字符串，使用 naive UTC 确保字符串比较一致
        now = now or datetime.now(timezone.utc).replace(tzinfo=None)

        # Find all reminders that should be sent
        pending_reminders = db.query(Reminder).filter(
            Reminder.is_sent == False,
            Reminder.remind_at <= now
        ).all()

        if pending_reminders:
            logger.info("[ReminderCheck] Found %s pending reminders (UTC now: %s)", len(pending_reminders), now)

        sent_results = []
        failed_results: List[int] = []

        for reminder in pending_reminders:
            # Get user and task info
            task = db.query(Task).filter(Task.id == reminder.task_id).first()
            if not task or task.is_deleted:
                logger.info("[ReminderCheck] Skipping reminder %s: task deleted or not found", reminder.id)
                reminder.is_sent = True
                reminder.sent_at = datetime.now(timezone.utc).replace(tzinfo=None)
                reminder.last_error = "关联任务已删除，跳过发送"
                db.commit()
                continue

            # 任务已完成就不该再提醒（status 2 = completed）。
            # 标记 is_sent 是为了不让它每分钟被反复扫出来。
            if task.status == 2 or task.completed_at is not None:
                logger.info("[ReminderCheck] Skipping reminder %s: task already completed", reminder.id)
                reminder.is_sent = True
                db.commit()
                continue

            user = db.query(User).filter(User.id == reminder.user_id).first()
            if not user:
                logger.info("[ReminderCheck] Skipping reminder %s: user not found", reminder.id)
                continue

            # 读取用户通知偏好：静音时段 / 周末免打扰 -> 顺延，不发送
            from app.services.notify_pref_gate import channel_enabled, deferred_until

            defer_to = deferred_until(user.notify_pref, now)
            if defer_to is not None:
                logger.info("[ReminderCheck] Reminder %s deferred to %s (quiet hours / weekend mute)", reminder.id, defer_to)
                reminder.remind_at = defer_to
                db.commit()
                continue

            logger.info(
                "[ReminderCheck] Processing reminder %s for task '%s' (user %s), channels: %s",
                reminder.id, task.title, user.id, reminder.notify_channels,
            )

            # 根据提醒方式发送通知
            all_channels = [c.strip() for c in reminder.notify_channels.split(",") if c.strip()] if reminder.notify_channels else ["web_push"]
            channels = [c for c in all_channels if channel_enabled(user.notify_pref, c)]
            sent_channels = []
            if not channels:
                # 用户在通知设置里关闭了该提醒用到的全部渠道：尊重偏好，不发送也不兜底
                reminder.is_sent = True
                reminder.sent_at = datetime.now(timezone.utc).replace(tzinfo=None)
                reminder.last_error = "用户已关闭对应通知渠道，未发送"
                db.commit()
                continue

            # 构建通知内容（供 fallback 使用）
            title = f"任务提醒: {task.title}"
            content = f"您的任务 '{task.title}' 即将到期，请注意处理。"
            if task.description:
                content += f"\n任务描述: {task.description}"

            for channel in channels:
                channel = channel.strip()
                if channel == "in_app":
                    try:
                        success = ReminderService._ensure_in_app_inbox_message(
                            db, user=user, task=task, reminder=reminder
                        )
                        error = None if success else "站内提醒写入失败"
                    except Exception as exc:
                        success, error = False, f"{type(exc).__name__}: {exc}"
                else:
                    success, error = ReminderService._send_by_channel(
                        channel=channel,
                        user=user,
                        task=task,
                        reminder=reminder
                    )
                ReminderService.record_send(
                    db,
                    user_id=user.id,
                    channel=channel,
                    ok=success,
                    error=error,
                    task_id=task.id,
                )
                if success:
                    sent_channels.append(channel)
                    logger.info("[ReminderCheck] Channel '%s' succeeded for reminder %s", channel, reminder.id)
                else:
                    logger.warning("[ReminderCheck] Channel '%s' failed for reminder %s", channel, reminder.id)

            # C4: 如果所有渠道都失败，尝试 fallback 到 email
            if not sent_channels and "email" not in channels and channel_enabled(user.notify_pref, "email"):
                fallback_success = ReminderService._send_email(user, task)
                ReminderService.record_send(
                    db,
                    user_id=user.id,
                    channel="email",
                    ok=fallback_success,
                    error=None if fallback_success else "兜底邮件发送失败（邮箱缺失或 SMTP 未配置/投递被拒）",
                    task_id=task.id,
                )
                if fallback_success:
                    sent_channels.append("email(fallback)")
                    logger.info("[ReminderCheck] Email fallback succeeded for reminder %s", reminder.id)
                else:
                    logger.error("[ReminderCheck] All channels failed for reminder %s, email fallback also failed", reminder.id)

            if not sent_channels:
                # 全渠道（含兜底邮件）都失败：不能标 is_sent，否则这条提醒永久丢失。
                # 计入 attempts，超过上限才放弃，避免坏数据把队列钉死。
                attempts = (reminder.attempts or 0) + 1
                reminder.attempts = attempts
                reminder.last_error = "全部通知渠道发送失败"
                if attempts >= ReminderService.MAX_SEND_ATTEMPTS:
                    reminder.is_sent = True
                    reminder.sent_at = datetime.now(timezone.utc).replace(tzinfo=None)
                    logger.error(
                        "[ReminderCheck] Reminder %s gave up after %s attempts",
                        reminder.id, attempts,
                    )
                else:
                    logger.warning(
                        "[ReminderCheck] Reminder %s will retry (attempt %s/%s)",
                        reminder.id, attempts, ReminderService.MAX_SEND_ATTEMPTS,
                    )
                failed_results.append(reminder.id)
                continue

            # 任意外部渠道成功时，若用户未关闭站内通知，也伴随写入一条站内提醒确保 APP/网页可见
            if sent_channels and "in_app" not in sent_channels and channel_enabled(user.notify_pref, "in_app"):
                try:
                    ReminderService._ensure_in_app_inbox_message(
                        db, user=user, task=task, reminder=reminder
                    )
                except Exception:
                    logger.exception("[ReminderCheck] Failed to mirror in_app inbox message for reminder %s", reminder.id)

            reminder.is_sent = True
            reminder.sent_at = datetime.now(timezone.utc).replace(tzinfo=None)
            reminder.last_error = None

            sent_results.append({
                "reminder_id": reminder.id,
                "task_id": task.id,
                "task_title": task.title,
                "user_id": user.id,
                "channels": sent_channels,
                "sent_at": reminder.sent_at.isoformat()
            })

        if sent_results or failed_results:
            db.commit()
            logger.info(
                "[ReminderCheck] Committed %s sent / %s retryable reminder results",
                len(sent_results), len(failed_results),
            )

        return sent_results

    @staticmethod
    def record_send(
        db: Session,
        *,
        user_id: int,
        channel: str,
        ok: bool,
        error: Optional[str] = None,
        task_id: Optional[int] = None,
    ) -> None:
        """写一条通知发送记录（成功失败都记；随外层事务一起提交）。"""
        from app.models.notify import NotificationRecord

        db.add(
            NotificationRecord(
                user_id=user_id,
                channel=(channel or "unknown")[:32],
                status="sent" if ok else "failed",
                error=None if ok else (error or "发送失败，详见服务端日志"),
                task_id=task_id,
            )
        )

    @staticmethod
    def _get_channel_config(user: User, channel_name: str) -> dict:
        """Get channel config from user's notify_pref, fallback to env settings."""
        notify_pref = user.notify_pref or {}
        channels = notify_pref.get("channels", {})
        config = channels.get(channel_name, {})
        return config if isinstance(config, dict) else {}

    # 各渠道 bool=False 时的失败原因（细节在服务端日志）
    _CHANNEL_FAIL_REASON = {
        "email": "邮件发送失败：邮箱缺失或 SMTP 未配置/投递被拒",
        "sms": "短信通道未配置",
        "web_push": "浏览器推送失败：无订阅或 VAPID 未配置",
        "desktop": "桌面通知失败：无订阅或 VAPID 未配置",
        "wx": "微信通知失败：未绑定或模板未配置",
        "app": "APP 推送失败：推送服务未配置",
    }

    @staticmethod
    def _send_by_channel(
        channel: str, user: User, task: Task, reminder: Reminder
    ) -> tuple[bool, Optional[str]]:
        """Send notification by specific channel.

        Returns (success, failure_reason)；成功时原因为 None。
        """
        title = f"任务提醒: {task.title}"
        content = f"您的任务 '{task.title}' 即将到期，请注意处理。"
        if task.description:
            content += f"\n任务描述: {task.description}"

        # Backward compatibility aliases
        channel_aliases = {
            "web_popup": "web_push",
            "wechat": "wx",
            "alarm": "desktop",
        }
        channel = channel_aliases.get(channel, channel)

        try:
            if channel == "email":
                ok = ReminderService._send_email(user, task)
            elif channel == "sms":
                ok = ReminderService._send_sms(user, title, content)
            elif channel == "web_push":
                ok = ReminderService._send_web_push(user, title, content, task)
            elif channel == "desktop":
                ok = ReminderService._send_desktop_notification(user, title, content, task)
            elif channel == "wx":
                ok = ReminderService._send_wechat(user, title, content)
            elif channel == "app":
                ok = ReminderService._send_app_push(user, title, content, task)
            else:
                ok = ReminderService._send_web_push(user, title, content, task)
            if ok:
                return True, None
            return False, ReminderService._CHANNEL_FAIL_REASON.get(
                channel, "发送失败，详见服务端日志"
            )
        except Exception as e:
            logger.exception("Failed to send reminder via %s", channel)
            return False, f"{type(e).__name__}: {e}"

    @staticmethod
    def _send_email(user: User, task: Task) -> bool:
        """Send email notification for a task using improved template."""
        if not user.email:
            return False

        from sqlalchemy.orm import object_session
        from app.services.smtp_settings import resolve_smtp_sync

        resolved = resolve_smtp_sync(object_session(task) or object_session(user), user=user, company_id=task.company_id)
        if not resolved or not resolved.is_complete():
            logger.warning("[EMAIL] Not configured (user / company / default / env)")
            return False
        smtp_host, smtp_user, smtp_password = resolved.host, resolved.user, resolved.password
        smtp_port, smtp_from = resolved.port, resolved.from_addr
        from app.utils.email import build_reminder_email, _send_smtp

        subject, html_body, reply_to, message_id = build_reminder_email(
            task_id=task.id,
            task_title=task.title,
            remind_message=f"您的任务「{task.title}」需要您的关注。",
            priority=task.priority or 1,
            due_date=task.due_date,
            description=task.description or "",
        )

        text_body = (
            f"任务提醒：{task.title}\n"
            f"截止时间：{task.due_date}\n"
            f"回复 done（或“完成”）即可完成该任务；也支持 取消/回复 xxx/提醒 时间"
        )

        return _send_smtp(
            to_email=user.email,
            from_addr=smtp_from,
            subject=subject,
            text_body=text_body,
            html_body=html_body,
            smtp_host=smtp_host,
            smtp_port=smtp_port,
            smtp_user=smtp_user,
            smtp_password=smtp_password,
            reply_to=reply_to,
            message_id=message_id,
        )

    @staticmethod
    def _send_sms(user: User, title: str, content: str) -> bool:
        """Send SMS notification using user's channel config."""
        config = ReminderService._get_channel_config(user, "sms")
        access_key_id = config.get("access_key_id")

        if not access_key_id:
            from app.core.config import settings as app_settings
            if not app_settings.ALIYUN_ACCESS_KEY_ID:
                logger.warning("[SMS] Not configured")
                return False

        from app.utils.sms import send_sms_mock
        # Use mock for now; real implementation needs user.phone field
        logger.info("[SMS] Would send to user %s: %s", user.id, title)
        return False

    @staticmethod
    def _task_push_url(task: Optional[Task]) -> str:
        if not task:
            return "/tasks"
        url = f"/tasks?task_id={task.id}"
        if getattr(task, "project_id", None):
            url += f"&project_id={task.project_id}"
        return url

    @staticmethod
    def _send_web_push(user: User, title: str, content: str, task: Task = None) -> bool:
        """Send browser web push notification using user's VAPID config."""
        from app.utils.web_push import send_web_push
        priority = (task.priority or 2) if task else 2
        return send_web_push(
            user=user,
            title=title,
            body=content,
            url=ReminderService._task_push_url(task),
            priority=priority
        )

    @staticmethod
    def _send_desktop_notification(user: User, title: str, content: str, task: Task = None) -> bool:
        """Desktop notifications via frontend Web Notification API."""
        from app.utils.web_push import send_web_push
        priority = (task.priority or 2) if task else 2
        return send_web_push(
            user=user,
            title=title,
            body=content,
            url=ReminderService._task_push_url(task),
            priority=priority,
        )

    @staticmethod
    def _send_wechat(user: User, title: str, content: str) -> bool:
        """Send WeChat notification using user's config."""
        if not user.wx_openid:
            return False
        config = ReminderService._get_channel_config(user, "wechat")
        template_id = config.get("template_id", "")
        if not template_id:
            logger.warning("[WECHAT] No template_id configured")
            return False
        from app.utils.wechat import send_subscribe_message, build_reminder_template_data
        template_data = build_reminder_template_data(title, "")
        return send_subscribe_message(
            openid=user.wx_openid,
            template_id=template_id,
            data=template_data,
            page="pages/index/index"
        )

    @staticmethod
    def _send_app_push(user: User, title: str, content: str, task: Task = None) -> bool:
        """Send mobile APP push notification."""
        from app.utils.jpush import send_push
        extras = None
        if task is not None:
            extras = {
                "type": "task_reminder",
                "task_id": task.id,
                "project_id": getattr(task, "project_id", None),
                "company_id": getattr(task, "company_id", None),
            }
        return send_push(alias=str(user.id), title=title, content=content, extras=extras)

    @staticmethod
    def get_upcoming_reminders(
        user_id: int,
        db: Session,
        hours: int = 24
    ) -> List[Reminder]:
        """Get upcoming reminders for a user within specified hours."""
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        end_time = now + timedelta(hours=hours)

        reminders = db.query(Reminder).filter(
            Reminder.user_id == user_id,
            Reminder.is_sent == False,
            Reminder.remind_at > now,
            Reminder.remind_at <= end_time
        ).order_by(Reminder.remind_at.asc()).all()

        return reminders

    @staticmethod
    def create_default_reminders(
        task_id: int,
        user_id: int,
        due_date: datetime,
        db: Session,
        default_remind_before: int = 15,
        notify_channels: str = "web_push"
    ) -> List[Reminder]:
        """Create default reminders for a task based on due date.

        Args:
            task_id: The task ID
            user_id: The user ID
            due_date: The task due date
            db: Database session
            default_remind_before: Minutes before due date to remind
            notify_channels: Notification channels (comma-separated)

        Returns:
            List of created reminders
        """
        reminders = []

        # Create reminder for default time (e.g., 15 minutes before)
        remind_at = due_date - timedelta(minutes=default_remind_before)

        if remind_at > datetime.now(timezone.utc).replace(tzinfo=None):
            reminder = Reminder(
                task_id=task_id,
                user_id=user_id,
                remind_at=remind_at,
                remind_type=0,  # before deadline
                notify_channels=notify_channels
            )
            db.add(reminder)
            reminders.append(reminder)

        db.flush()
        return reminders
