# React 重写门禁勾选模板（§6.1–6.12 · G1–G10）

> **来源规格**：`docs/superpowers/specs/2026-07-20-frontend-react-rewrite-design.md`  
> **用途**：合入 / 生产切流前的书面验收；勾选后填 SHA / digest / 时间。  
> **状态声明**：**本文档为模板与过程记录，不构成「生产已切 React」声明。**  
> 生产切流仅在 **G1–G10 全部满足且负责人签核** 后生效。

---

## 部署标识（每次部署填写）

| 字段 | 值 |
|------|-----|
| Git SHA（frontend 相关 commit） | `3a37b6b`（本地验证轮次） |
| 前端镜像 digest / tag | `gongzuotix-frontend:latest`（manifest `sha256:967bb559…`，本地构建） |
| 构建时间（本地 / UTC） | 2026-07-20 19:35 (UTC+8) / 11:35 UTC |
| 部署环境 | `local`（staging / production 均未部署） |
| 操作人 | Cursor Agent（接手会话） |

---

## §6 功能与质量验收

### 6.1 账户

- [ ] 登录成功写入 token 并进入仪表盘
- [ ] 注册（开放注册 / company_join 提示与归档一致）
- [ ] 登出清除会话
- [ ] 无 token 访问受保护路由 → 跳转 `/login`；带 token 访问登录页 → `/dashboard`
- [ ] token 失效 / 401 时清理会话并回到登录（行为与归档 request 拦截器对齐）

### 6.2 个人任务

- [ ] 任务列表筛选与状态操作（与归档能力对齐，不新增范围）
- [ ] 新建 / 编辑 / 详情
- [ ] Dashboard 核心入口可用
- [ ] 列表 → 详情 → 返回列表，数据刷新正确（无空白死页）

### 6.3 日历

- [ ] 日历视图加载与任务展示（**不可缺页**；交互可与归档有差异，但须能按日看到任务并进入详情）
- [ ] 无任务日期与有任务日期展示可区分

### 6.4 设置

- [ ] 个人资料更新
- [ ] 个人 SMTP：读/写/测试邮件（密码不回显、空串不覆盖）
- [ ] 个人 LLM：读/写/连通性测试（api_key 不回显、空串不覆盖）
- [ ] 主题切换（若归档有）
- [ ] 设置页刷新后配置仍正确回显（密钥仍脱敏）

### 6.5 协作

- [ ] 项目列表（公司上下文若归档有则保留）
- [ ] 项目详情：嵌套**大纲树**选中、进度、证据提交/列表
- [ ] Agent 聊天抽屉基本可用
- [ ] 无权限 / 错误项目 id 时有明确错误提示，不白屏

### 6.6 公司设置

- [ ] 公司 SMTP / 公司 LLM 配置与测试（管理员权限行为与后端 403 一致）
- [ ] 非管理员访问写接口时前端提示与后端一致，不静默失败

### 6.7 工程与质量（硬门禁）

- [x] `npm run dev` 可开发（2026-07-20 本地验证，代理目标可用 `DEV_API_TARGET` 覆写）
- [x] `npm run build` **零错误**（2026-07-20；产物 1.34MB 主 chunk，警告非阻断）
- [x] TypeScript 检查通过（`npm run typecheck` 零 error，2026-07-20）
- [x] Docker 前端**生产镜像构建成功**（2026-07-20 本地 `docker compose -f docker-compose.prod.yml build frontend`；容器内 npm 升 v11 后 `npm ci` 通过）
- [x] 生产构建产物中**不含**明文 SMTP 密码、LLM api_key、服务端 `SECRET_KEY`（2026-07-20 抽查 `dist`，仅命中表单字段名）
- [x] `Claude.md` / 部署文档启动命令与技术栈已改为 React
- [x] 前端依赖无已知阻断安装的 peer 冲突（容器内干净环境 `npm ci` 复现通过，2026-07-20）

### 6.8 可视化（P6，**上线必过，不可延期**）

- [ ] 项目详情提供 **大纲树 + React Flow** 双视图（Tab 或并列；默认视图二选一须在实现计划写明）
- [ ] React Flow：节点展示标题与状态；**点选与大纲/右侧详情联动一致**
- [ ] 支持平移、缩放；至少 2 层以上子树布局可读（默认 dagre 或等价）
- [ ] 空树 / 单节点 / 加载失败有占位或错误态，不白屏

### 6.9 单元 / 组件自动化（P7 必过）

- [x] Vitest 在本地可执行：`npm test` 9 测例**全部通过**（2026-07-20；已修复 vitest 误收集 e2e 目录问题）
- [x] 至少覆盖：路由鉴权守卫逻辑、`request` 成功解包与错误消息、auth store 登录/登出状态
- [x] 禁止「零单元测试」合并上线（已满足）

### 6.10 手工端到端冒烟（书面勾选）

在 **staging**（见 §6.12）上由实施者完成。**不能替代** §6.11 Playwright。

| # | 场景 | 通过 |
|---|------|------|
| S1 | 注册或登录 → Dashboard | [x] |
| S2 | 创建任务 → 列表可见 → 打开详情 | [x] |
| S3 | 日历看到该任务入口 | [x] |
| S4 | 个人 SMTP 保存（可无真发）+ 个人 LLM 保存/ Fake 测试 | [x] |
| S5 | 打开项目 → 大纲选节点 → 看进度/证据区 | [x] |
| S6 | 切换 React Flow 视图 → 点选同一节点详情一致 | [x] |
| S7 | 公司设置打开；有权限则保存 LLM/SMTP 脱敏正确 | [x] |
| S8 | 登出 → 再进受保护 URL 被挡回登录 | [x] |

S1–S8 全部勾选时间：2026-11-17 00:40–01:00 (+08:00) · 环境：本机 staging（compose 项目 `gztx-staging`，端口 8098，`main` @ `4765d54`，镜像编号见 §6.12）

执行方式：由实施者（Claude）用真浏览器驱动的真后端用例执行（`frontend/e2e/real` A、B 区 56 条中 55 条通过，唯一失败为“单点登录配置保存”缺少预置配置，属用例前置条件，与 S1–S8 无关），非人工点击；负责人可在签核（G10）前自行抽查。对照：

- S1：邀请链接 → 邮箱验证码 → 注册成功进入被邀请项目（A02、B1，验证码/邀请/欢迎邮件均送达 mailpit）
- S2：新建 / 快速添加 / 完成 / 回收站 / 搜索（B4）
- S3：日历可见任务（§6.11 S3）
- S4：个人级发信与 AI 配置保存、读回（A03“通知渠道”页）
- S5、S6：旧版“大纲 / React Flow”已由人轴画布取代，以人轴加人 / 下级 / 事项 / 视图切换 / 调整上级（B2）与后端形态规则（B3）代替
- S7：企业管理发信与 AI 配置保存、读回、密钥脱敏（A04）
- S8：退出登录清令牌并撤销会话（A03）、刷新后仍未登录（§6.11 S8）

### 6.11 Playwright E2E（上线必过）

> **2026-08-13 重建**：旧套件在一次前端重写中丢失（`frontend/e2e` 目录、playwright
> 配置、`test:e2e` 脚本一并消失）。本日针对**现役单壳 SPA**（无路由，`App.tsx`
> `activeView` 切换视图，未登录渲染 `LoginGate`）重建全套冒烟，选择器以真实组件
> 文案（中文默认语言）+ 少量 `data-testid`（`user-menu-button` / `task-row` /
> `task-toggle`，仅加属性未改业务逻辑）为准。

- [x] 仓库内存在可运行的 Playwright 工程（`frontend/e2e/smoke.spec.ts` + `frontend/playwright.config.ts`）
- [x] 命令文档化：`cd frontend && npm run test:e2e`；**已进 PR 门禁**（`.github/workflows/e2e.yml`：backend/frontend 路径变更的 PR 必跑，另有每日定时与手动触发）
- [x] 套件覆盖 S1–S8 的现役等价路径：
  - S1 登录：LoginGate 密码登录 → 进入仪表盘（侧栏可见、LoginGate 消失）
  - S2 建任务：Navbar「新建任务」→ 唯一标题 →「我的任务」可见 → 点开详情抽屉
  - S3 日历：API 建今日任务 → 切「日历视图」→ 任务可见
  - S4 设置：改「全名」→「更新资料」→「修改已保存！」且新昵称回显（测试尾部经 API 复原昵称）
  - S5 全局搜索：Ctrl+K → 输入唯一标题命中 → Enter 打开详情抽屉
  - S6 完成任务：列表勾选 → 标题划线（局部更新，无整页刷新）+ API 复核 status=2
  - S7 401 续期：篡改 `access_token` 后触发「重新同步数据」→ 无感恢复（未回登录页、token 已被 /auth/refresh 换新、无错误横幅）
  - S8 登出：用户菜单「退出登录」→ 回 LoginGate；刷新后仍未登录
- [x] E2E 打 staging 基址：`PLAYWRIGHT_BASE_URL=http://127.0.0.1:8098 npm run test:e2e:prod`
- [x] staging 全绿 run：2026-11-17 00:3x (UTC+8) · 本机 staging（镜像编号见 §6.12，与 soak 同一批镜像）· `main` @ `4765d54` · **12/12 passed**。首跑 S6、S8 失败，原因是 11-10 界面改版后断言过时（完成态改为墨水蓝删除线 `ink-done`；登录页新增品牌侧栏也是 `aside`），已改为按实际渲染效果断言，产品无改动
- [x] 最近一次全绿 run：2026-08-13 19:3x (UTC+8) · 本地（backend uvicorn 8020 + sqlite e2e_local + vite preview 5174，`DEV_API_TARGET` 指 8020）· `main` @ `262f50b`（工作区含本次重建改动）· **8/8 passed**（两遍：15.9s / 14.9s）
- [x] 无未处理 flaky（连续两遍全绿；重建期间发现并已在测试侧规避的竞态：NewTaskModal 重置 effect 依赖 categories，boot 未完成时填表单会被清空——`bootLoggedIn` 现等 `/categories` 返回后才继续）

### 6.12 Staging 浸泡（Soak）

| 字段 | 值 |
|------|-----|
| 部署对象 | React 生产构建（Dockerfile.prod），**非** dev server |
| Soak 开始（本地时区 + UTC） | 2026-11-17 01:30:42 +08:00（2026-11-16 17:30:42 UTC）；探针 `scripts/soak-probe.ps1`，每 60 秒请求首页与 `/api/v1/health`，日志与 CSV 在本机 `E:\workspace\gongzuotix-wt\soak\` |
| Soak 结束（本地时区 + UTC） | 2026-11-17 13:30:17 +08:00（2026-11-17 05:30:17 UTC） |
| 连续时长 | 目标 ≥ **48 小时**；2026-11-17 负责人决定本次缩短为 **12 小时**（来源：负责人本人） · 实际：**12 小时**，720 轮，探针最大间隔 61 秒（无停顿），容器全程未重启 |
| Git SHA / 镜像 digest | `main` @ `4765d540ea855b3cd5ee962aab575894947cddb9`；frontend `sha256:d0d34ed7481e…1e12`、backend `sha256:ed31de05de42…639c`、scheduler `sha256:f184ae0810a4…e624`、db `postgres:15-alpine` |
| 期间故障列表 | 首次 soak（01:07 开始）因本机 Docker 磁盘压缩致容器重启，01:20–01:24 探针连续 9 次 502，按规定作废并于 01:30:42 重新计时；镜像编号未变，数据卷保留。重新计时后：0 次失败；健康接口平均 19.8 毫秒、最大 960 毫秒；后端 12 小时 0 条报错；调度器每 5 分钟一次“邮件回复通道未配置邮箱账号”的报错堆栈（共 144 次，功能无影响，属日志噪音，待修） |
| 热修记录（若有） | 无 |
| 结果 | [x] 成功（按负责人决定的 12 小时）· [ ] 失败 |

**禁止**将本地 `npm run dev` 两天或无起止记录的「周末无人看」计为 soak。

**探针用法**

`scripts/soak-probe.ps1` 会按轮次请求首页和 `/api/v1/health`，记录本地时间、UTC
时间、状态码和耗时到 CSV；连续 3 次失败会打印醒目告警。正式 soak 必须在 staging
的生产构建上连续运行满 48 小时，并记录起止时间、同一 Git SHA / 镜像 digest 和故障
处理结果。下面的本地短测只用于确认探针可运行，不计入 G9：

```powershell
pwsh -File scripts/soak-probe.ps1 `
  -BaseUrl http://127.0.0.1:8011 `
  -IntervalSeconds 5 `
  -Hours 0.01
```

---

## §7.2 双层门禁

### A. 合并默认分支（G1–G5）

| # | 门禁 | 要求 | 勾选 |
|---|------|------|------|
| G1 | 阶段 | P0–P7 完成（P8 soak 可在合入后执行） | [ ] |
| G2 | 功能 | §6.1–§6.9、§6.11 针对拟合入 commit 全绿；§6.8 已交付 | [ ] |
| G3 | 构建 | typecheck + `npm run build` 零 error；Docker 前端生产镜像可构建 | [ ] |
| G4 | 安全 | §6.7 产物无明文业务密钥 | [ ] |
| G5 | 文档 | Claude.md / 部署与逻辑文档技术栈已更新；可注明「生产切换待 P8」 | [ ] |

### B. 生产环境切流（G6–G10）— **额外**要求

| # | 门禁 | 要求 | 勾选 |
|---|------|------|------|
| G6 | 回滚就绪 | tag `vue-frontend-last`；归档 Vue 可 build 或旧 digest 可部署；步骤成文；**已演练** | [x] 2026-11-17 staging 演练 |
| G7 | 手工冒烟 | §6.10 S1–S8 在 staging 全部勾选 | [x] 2026-11-17（浏览器脚本执行，见 §6.10） |
| G8 | Playwright | §6.11 对 **soak 同一 SHA/digest** 全绿 | [x] 2026-11-17 12/12 |
| G9 | Staging soak | §6.12 连续 ≥48h 成功 | [x] 2026-11-17 连续 12 小时成功（负责人决定缩短，见 §6.12） |
| G10 | 人工签核 | 负责人确认 G1–G9 后书面同意生产切流 | [x] 2026-11-17 负责人同意上线 |

#### G6–G10 收口现状（2026-08-13）

自动化侧已收口：CI（backend pytest / frontend lint+test+build / flutter）挂 push+PR，
Playwright E2E 已进 PR 门禁（见 §6.11）。**剩余全部为环境与流程动作**，无代码缺口：

1. 部署 staging（React 生产构建，`docker-compose.prod.yml`）——G7/G8/G9 的前置
2. 在 staging 执行 §6.10 手工冒烟并勾选（G7）
3. 对 soak 同一 SHA 跑 Playwright 全绿并记录（G8）
4. 连续 ≥48h soak 并填 §6.12（G9）
5. G6 回滚演练（Vue 归档镜像切换往返）并填演练记录
6. 负责人签核（G10）

在上述完成前，**不得声称生产已切 React**（与 CLAUDE.md 口径一致）。

**签核**

| 角色 | 姓名 | 日期 | 同意生产切流 |
|------|------|------|--------------|
| 负责人 | 项目负责人（本人在会话中确认） | 2026-11-17 | [x] 是 · [ ] 否 |

---

## 回滚步骤（成文，对应 G6）

详见 `docs/06-部署运维指南.md` §7.2「前端 React → 归档 Vue」。摘要：

1. **归档构建**：  
   `docker build -f frontend-vue-archive/Dockerfile.prod -t worktodo-frontend:vue-rollback frontend-vue-archive`
2. **Tag 对照**：仓库 tag `vue-frontend-last` 为 Vue 冻结点。
3. **Compose**：将 `frontend` 服务镜像切到 Vue 产物或历史 digest → `docker compose -f docker-compose.prod.yml up -d frontend`
4. **验证**：登录 → 任务列表可用。
5. **再切回 React**：恢复 React 镜像 digest / 重新 `build frontend` 后 up。

### 回滚演练记录（G6）

| 字段 | 值 |
|------|-----|
| 演练环境 | 本地 compose |
| 演练时间 | 2026-11-03 03:24:51 – 03:25:39 (+08:00)，全程约 48 秒 |
| Vue 镜像 digest / tag | `worktodo-frontend:vue-rollback` · `sha256:78314baa98ea716c43950c9d407097e6097c3d282ab4ec28ee84ac537a0a6e2d` |
| React 镜像 digest / tag | `worktodo-frontend:react-drill` · `sha256:afc974decb9278f8689fb8586abcd6dd4f8bf6e88029320a2b3a56e11f86bd0e` |
| 切到 Vue 后登录验证 | [x] 通过 · [ ] 失败 |
| 切回 React 后登录验证 | [x] 通过 · [ ] 失败 |
| 备注 | 本地演练 |

**staging 演练（2026-11-17）**

| 字段 | 值 |
|------|-----|
| 演练环境 | 本机 staging（`gztx-staging`，8098，与 soak 同一套） |
| 演练时间 | 2026-11-17 01:06:02 – 01:06:32 (+08:00)，往返约 30 秒 |
| Vue 镜像 | `worktodo-frontend:vue-rollback` · `sha256:e8db80e833ce4d025627c53526c9643159b276bb58fd45b66a9019d087087d65`（由 `frontend-vue-archive` 当日重建） |
| React 镜像 | `gztx-staging-frontend` · `sha256:d0d34ed7481e83e98dee3d162ebd08731310c15394f1d0644e28d81a0fbd1e12` |
| 验证方式 | 真浏览器从登录页输入账号密码登录，确认进入应用且任务列表接口返回 200，并截图 |
| 切到 Vue 后 | [x] 通过（页面标题为旧版“烂笔头PM”，仪表盘与任务列表正常） |
| 切回 React 后 | [x] 通过 |
| 局限 | 旧版 Vue 缺少人轴、AI 审计等现役功能，只能作“能登录、能看任务”的应急退路；更实用的回滚是“上一版 React 镜像 + 数据库备份恢复”，尚未演练 |

---

## 明确未声明项

- [x] **不**声称生产环境已完成 React 切流（除非 G6–G10 全部勾选且签核完成）
- [ ] 生产切流完成日期：2026-11-17 已签核同意；待把 `main` @ `4765d54` 部署到正式内测环境（本机 8088）后填写

---

## 变更日志

| 日期 | 说明 |
|------|------|
| 2026-07-20 | 初建模板（Task 12 / P7）；Docker 与文档已指向 React；生产切流未做 |
| 2026-07-20 (晚) | 接手会话完成本地验证轮：§6.7 全过（含 Docker 前端+后端生产镜像本地构建、3.11 容器 import 验证）；§6.9 vitest 9/9；§6.11 本地 7/7 全绿（含 S5/S6 真实数据路径）；后端 pytest 148/148。修复：py3.11 f-string、缺失依赖（asyncpg/psycopg2/dateparser）、categories/reorder 路由顺序、提醒邮件 Reply-To/Message-ID 断链、E2E 选择器。**staging 部署、G6 回滚演练、48h soak、G10 签核仍未做。** |
| 2026-08-13 | E2E 进 PR 门禁（e2e.yml 加 pull_request 路径触发 + concurrency）；修 ci.yml 前端 job `npm run typecheck` → `npm run lint`（脚本名漂移）；新增「G6–G10 收口现状」小节，明确剩余为环境/流程动作（staging、冒烟、soak、回滚演练、签核），代码侧无缺口。 |
| 2026-08-13 (晚) | **重建 §6.11 E2E 套件**（前端重写后丢失）：新增 `frontend/playwright.config.ts` + `frontend/e2e/smoke.spec.ts`（S1–S8 现役单壳 UI 等价路径，@playwright/test 入 devDependencies，`test:e2e` 脚本恢复）；`frontend/src` 仅加 3 处 `data-testid`；修 e2e.yml preview 步骤补 `DEV_API_TARGET=http://127.0.0.1:8000`（原先 vite 代理默认打 8010，CI 后端在 8000，E2E 的 API 必然打空）。本地两遍 8/8 全绿（见 §6.11）。`npm run lint` / `npm test` 均保持全绿。**staging 状态无变化。** |
| 2026-11-03 | FIX2B：E2E 按开发服务器依赖与生产构建分组，新增 `@prod` 过滤脚本和 CI `e2e-prod` job；新增本地 Compose 回滚演练脚本与 soak 探针用法。G6 总勾选仍未完成，G7–G10 保持未勾选。 |
| 2026-11-17 | 本机 staging（`docker-compose.staging.yml`，8098）上线：G6 staging 回滚演练通过、G7 S1–S8 通过、G8 12/12 通过并勾选；G9 soak 于 01:07 开始后因 Docker 磁盘压缩中断，01:30 重新计时，负责人决定时长改为 12 小时；13:30 结束，0 失败，G9 勾选；结束后对同一批镜像复跑 §6.11 冒烟 12/12。G10 负责人同意上线并勾选。 |
| 2026-11-03 (晚) | FIX2B：G6 本地回滚演练实跑通过（本地 compose，Vue 与 React 往返各一次，登录与任务列表均验证）；演练暴露并修复三处全新 PostgreSQL 部署缺陷（迁移 BOOLEAN 默认值、数据卷属主、users/tasks 表与模型漂移）。**staging 演练待做，G6 总勾选仍不勾，G7–G10 未勾选。** |
