# 给 AI 的部署指令（烂笔头 测试服务器）

## 你要做的事（3 步）

1. 把整个 `__PKG__` 文件夹拷到目标 Windows 电脑，放到 `D:\lanbitou`（不能含中文和空格）。
2. 要用 AI 功能：把 `igrok.env` 也拷进 `D:\lanbitou`，和 `install.ps1` 放在同一层。
3. 在那台电脑上打开 Claude Code、Codex 或 Cursor，把下面「指令块」整段粘贴进去。AI 中途只会问你两件事：**管理员邮箱**、**管理员密码**；需要改防火墙时会请你点同意。

装完后，把 AI 回传的「网页地址」发给我，用来打安卓安装包。

---

## 指令块（整段复制粘贴给 AI）

````text
你是部署执行者。任务：在这台 Windows 电脑上，用 D:\lanbitou 里的离线部署包把“烂笔头”测试服务器装好、跑通，并回传证据。全程用简体中文和我沟通。

【已知情况】
- 部署包目录：D:\lanbitou（若我放在别处，以 install.ps1 所在目录为准，下文统称“包目录”）。
- 包内有：install.ps1（一键安装脚本）、docker-compose.yml、images\lanbitou-images.tar（离线镜像）、部署说明.md。
- 只需 Docker Desktop，不联网、不装开发工具、不构建镜像、不改任何源码和 docker-compose.yml。
- 包目录里若有 igrok.env，它含 AI 密钥：只检查文件是否存在，禁止打开、打印、复制或上传它的内容。

【必须先问我的事，问完再动手】
1. 管理员邮箱（必填）。
2. 管理员密码：至少 8 位，含字母和数字。只放进当前 PowerShell 进程的环境变量，不写进任何文件，不在回复里复述。
其余参数用默认值：账号 admin、端口 8088、公司名“测试公司”、访问地址用脚本自动检测到的局域网 IP（检测到多个时把列表给我选）。

【步骤】
1. 环境检查：
   - 运行 docker version --format '{{.Server.Version}}' 和 docker compose version --short。
   - Docker 没在运行：请我手动打开 Docker Desktop，等出现 Engine running 后再继续；不要自己去装或改 Docker 设置。
   - Compose 低于 2.24：停下，告诉我需要升级 Docker Desktop。
   - 运行 docker ps -a --format '{{.Names}} {{.Ports}}'，确认 8088 端口没被别的容器或程序占用（也可用 Get-NetTCPConnection -LocalPort 8088）。被占用就停下来问我换哪个端口。
2. 查局域网 IP：Get-NetIPAddress -AddressFamily IPv4，取 192.168.x.x / 10.x.x.x / 172.16-31.x.x 且网卡名不含 vEthernet、WSL、Docker、VMware、VirtualBox 的地址。
3. 无人值守安装（在包目录下，用同一个 PowerShell 进程执行）：
   $env:BOOTSTRAP_ADMIN_PASSWORD = '<我给的密码>'
   powershell -ExecutionPolicy Bypass -File .\install.ps1 -Address <局域网IP> -Port 8088 -AdminUser admin -AdminEmail <我给的邮箱> -Company 测试公司 -NoPause
   Remove-Item Env:BOOTSTRAP_ADMIN_PASSWORD
   - 首次导入镜像要 1～3 分钟，健康检查最多再等 3 分钟，请耐心等，不要中途杀掉。
   - 脚本可重复运行：已有的 .env、镜像、管理员都会跳过，不会清数据。失败后修好原因可直接重跑。
4. 防火墙：这一步改的是系统安全设置，先把下面这条命令给我看并征得我同意；同意后如果你没有管理员权限，就让我自己用“以管理员身份运行”的 PowerShell 执行：
   New-NetFirewallRule -DisplayName "lanbitou 8088" -Direction Inbound -Protocol TCP -LocalPort 8088 -Action Allow -Profile Private,Domain
5. 验收（每一项都要真跑，把命令输出贴给我）：
   a. docker compose -p lanbitou ps：db、migrate（已正常退出）、backend、scheduler、frontend、nginx、mailpit 都在，没有反复 Restarting。
   b. Invoke-WebRequest http://<局域网IP>:8088/api/v1/health -UseBasicParsing 返回 200。
   c. Invoke-WebRequest http://<局域网IP>:8088/ -UseBasicParsing 返回 200，页面内容含 <div id="root">。
   d. 管理员登录：
      $body = @{ username = '<邮箱>'; password = $env:TMP_PW } | ConvertTo-Json
      Invoke-RestMethod -Method Post -Uri http://<局域网IP>:8088/api/v1/auth/login -ContentType 'application/json' -Body $body
      （密码同样只放进临时环境变量 TMP_PW，用完删除；只回报登录成功或失败，不要贴出返回的令牌。）
   e. Invoke-WebRequest http://localhost:8025 -UseBasicParsing 返回 200（本机收信页，验证码看这里）。
   f. AI 配置：包目录里有 igrok.env 就回报“有”，没有就回报“没有，AI 功能暂不可用”。

【禁止】
- 不运行 docker compose down -v，不删除数据卷、.env、keys\ 文件夹（删了数据和授权就没了）。
- 不动这台电脑上与 lanbitou 无关的容器、端口和程序；不改电源、代理、Docker 设置。
- 不打印 .env、keys\ 下任何文件、igrok.env 的内容。
- 遇到解决不了的报错：停下，原样贴出报错，不要猜着改脚本或改配置。

【完成后回传给我】
1. 网页地址：http://<局域网IP>:8088
2. 第 5 步 a～f 的结果，每项注明“通过 / 失败”，并附命令输出摘要。
3. 防火墙规则是否已添加。
4. 提醒我备份：包目录下的 .env、keys\ 文件夹、以后 backups\ 里的数据库备份。
````

---

## 常见卡点（AI 回报这些时你怎么办）

| AI 说 | 你要做的 |
|---|---|
| Docker 没在运行 | 打开 Docker Desktop，等左下角出现 Engine running，回复“好了” |
| 8088 被占用 | 回复一个别的端口，比如 8090；之后发给我的地址也换成这个端口 |
| 需要管理员权限加防火墙 | 右键开始菜单 → 终端（管理员），粘贴 AI 给的那条命令 |
| 别的电脑打不开网页 | 先确认防火墙已放行；公司网络有隔离时找网管放行该端口 |
| 安装报错停下 | 把 AI 贴出的报错原文发给我 |

装好以后的日常操作（启停、备份、升级）见同目录的《部署说明.md》。
