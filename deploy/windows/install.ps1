# 烂笔头 测试服务器一键安装（Windows + Docker Desktop）
# 用法：双击同目录的「安装.bat」，或在 PowerShell 里运行：
#   powershell -ExecutionPolicy Bypass -File .\install.ps1
# 可重复运行：已生成的配置、已导入的镜像、已建的管理员都会跳过，不会覆盖数据。
# 无人值守：.\install.ps1 -Address 192.168.1.20 -Port 8088 -AdminUser admin -AdminEmail a@b.com -Company 测试公司
#   （管理员密码放在环境变量 BOOTSTRAP_ADMIN_PASSWORD 里；不给的参数会提示输入）
param(
    [string]$Address = '',
    [string]$Port = '',
    [string]$AdminUser = '',
    [string]$AdminEmail = '',
    [string]$Company = '',
    [string]$Project = 'lanbitou',
    [switch]$NoPause
)

# 用 Continue：Windows PowerShell 5.1 在 Stop 下会把外部命令的 stderr 当成致命错误；每步改查退出码
$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath $PSScriptRoot
$Version = '__VERSION__'
$Utf8 = New-Object System.Text.UTF8Encoding($false)

function Step($text) { Write-Host ""; Write-Host "== $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host ""; Write-Host "安装中止：$text" -ForegroundColor Red; if (-not $NoPause) { Read-Host "按回车退出" }; exit 1 }
function Ask($value, $prompt) { if ($value) { return $value }; return (Read-Host $prompt) }
function NewSecret([int]$bytes = 48) {
    $b = New-Object byte[] $bytes
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    return ([Convert]::ToBase64String($b) -replace '[+/=]', '')
}
function NewHex([int]$bytes = 24) {
    $b = New-Object byte[] $bytes
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    return -join ($b | ForEach-Object { $_.ToString('x2') })
}

if ($PSScriptRoot -match '[^\x00-\x7F]' -or $PSScriptRoot -match ' ') {
    Fail "安装目录不能含中文或空格（当前：$PSScriptRoot）。请把整个文件夹放到例如 D:\lanbitou 再运行。"
}

Step "1/6 检查 Docker"
try { docker version --format '{{.Server.Version}}' | Out-Null } catch { }
if ($LASTEXITCODE -ne 0) { Fail "没有检测到正在运行的 Docker。请先安装并启动 Docker Desktop，等左下角显示 Engine running 后再运行本脚本。" }
$composeVer = (docker compose version --short) -replace '^v', ''
if ([version]($composeVer -replace '[^0-9.].*$', '') -lt [version]'2.24') { Fail "Docker Compose 版本过旧（$composeVer），请把 Docker Desktop 升级到最新版。" }
Write-Host "Docker 正常，Compose $composeVer"

Step "2/6 导入离线镜像"
$need = @("lanbitou/backend:$Version", "lanbitou/frontend:$Version", 'postgres:15-alpine', 'nginx:alpine', 'axllent/mailpit:v1.21')
# docker image inspect 找不到镜像时仍会输出 []，只能看退出码
$missing = $need | Where-Object { docker image inspect $_ *> $null; $LASTEXITCODE -ne 0 }
if ($missing) {
    $tar = Join-Path $PSScriptRoot 'images\lanbitou-images.tar'
    if (-not (Test-Path $tar)) { Fail "找不到镜像包 images\lanbitou-images.tar" }
    Write-Host "正在导入镜像（约 2GB，需要 1～3 分钟）……"
    docker load -i $tar
    if ($LASTEXITCODE -ne 0) { Fail "镜像导入失败" }
} else { Write-Host "镜像已存在，跳过" }

Step "3/6 生成配置"
if (Test-Path .env) {
    Write-Host ".env 已存在，沿用原配置（要重新生成请先备份并删除 .env）"
} else {
    $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -match '^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)' -and $_.InterfaceAlias -notmatch 'vEthernet|WSL|Loopback|Docker|VMware|VirtualBox' } |
        Select-Object -ExpandProperty IPAddress
    $guess = @($ips)[0]
    Write-Host "其他人访问这台电脑用的地址（局域网 IP 或域名）。检测到：$($ips -join '、')"
    $hostIn = Ask $Address "请输入访问地址 [直接回车用 $guess]"
    if ([string]::IsNullOrWhiteSpace($hostIn)) { $hostIn = $guess }
    if ([string]::IsNullOrWhiteSpace($hostIn)) { Fail "没有访问地址" }
    $portIn = Ask $Port "网页端口 [直接回车用 8088]"
    if ([string]::IsNullOrWhiteSpace($portIn)) { $portIn = '8088' }
    $appUrl = "http://${hostIn}:${portIn}"

    Write-Host "正在生成授权密钥……"
    New-Item -ItemType Directory -Force keys | Out-Null
    $out = docker run --rm -v "${PSScriptRoot}\scripts:/app/scripts:ro" -v "${PSScriptRoot}\keys:/keys" "lanbitou/backend:$Version" python scripts/gen_license_keypair.py --private-key-file /keys/license.key 2>&1
    $pub = ($out | Where-Object { $_ -match '^[A-Za-z0-9_-]{40,}$' } | Select-Object -Last 1)
    if (-not $pub -or -not (Test-Path keys\license.key)) { Fail "授权密钥生成失败：$out" }

    $db = NewHex 24
    $envText = @"
# 烂笔头 测试服务器配置（install.ps1 于 $(Get-Date -Format 'yyyy-MM-dd HH:mm') 生成）。勿外发；与 keys\ 一起备份。
APP_VERSION=$Version
HTTP_PORT=$portIn
SECRET_KEY=$(NewSecret 48)
DEBUG=false
APP_URL=$appUrl
CORS_ORIGINS=["$appUrl"]
DB_USER=worktodo
DB_PASSWORD=$db
DB_NAME=worktodo
DATABASE_URL=postgresql+asyncpg://worktodo:$db@db:5432/worktodo
DEPLOY_MODE=single_company
DEFAULT_COMPANY_SLUG=default
LICENSE_VERIFY_MODE=ed25519
LICENSE_PUBLIC_KEY=$pub
REGISTRATION_MODE=invite_only
PHONE_VERIFICATION_REQUIRED=false
REGISTER_VERIFICATION_REQUIRED=true
# 发信：默认进本机邮件捕获（http://localhost:8025）。要让别人收到真实邮件，
# 登录后在「企业管理 → 通知渠道」配置公司发信邮箱即可，无需改这里。
SMTP_HOST=mailpit
SMTP_PORT=1025
SMTP_USER=capture
SMTP_PASSWORD=capture
SMTP_FROM=noreply@lanbitou.local
INTEGRATION_SECRET_KEY=$(NewSecret 48)
WEBRTC_STUN_URLS=
TRUST_PROXY_HEADERS=true
"@
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot '.env'), $envText, $Utf8)
    Write-Host "已生成 .env，访问地址 $appUrl"
}
if (Test-Path igrok.env) { Write-Host "检测到 igrok.env：AI 功能将使用其中的模型配置" }
else { Write-Host "未放 igrok.env：AI 功能暂不可用，可之后放入该文件再重新运行本脚本，或登录后在网页里配置" -ForegroundColor Yellow }

if (-not (Test-Path keys\mailpit.crt)) {
    Write-Host "正在生成本机邮件捕获用的自签名证书……"
    New-Item -ItemType Directory -Force keys | Out-Null
    docker run --rm -v "${PSScriptRoot}\keys:/keys" "lanbitou/backend:$Version" openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=mailpit" -addext "subjectAltName=DNS:mailpit" -keyout /keys/mailpit.key -out /keys/mailpit.crt 2>&1 | Out-Null
    if (-not (Test-Path keys\mailpit.crt)) { Fail "邮件捕获证书生成失败" }
}

Step "4/6 启动服务"
docker compose -p $Project up -d
if ($LASTEXITCODE -ne 0) { Fail "服务启动失败，请把上面的报错发给开发者" }
$port = ((Get-Content .env | Where-Object { $_ -like 'HTTP_PORT=*' }) -split '=', 2)[1]
$ok = $false
for ($i = 0; $i -lt 60; $i++) {
    try { if ((Invoke-WebRequest "http://127.0.0.1:$port/api/v1/health" -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200) { $ok = $true; break } } catch { }
    Start-Sleep 3
}
if (-not $ok) { Fail "服务 3 分钟内没有就绪。可运行 docker compose -p $Project logs backend 查看原因" }
Write-Host "服务已就绪"

Step "5/6 初始化公司与管理员"
if (Test-Path keys\.initialized) {
    Write-Host "之前已初始化，跳过"
} else {
    $u = Ask $AdminUser "管理员账号 [直接回车用 admin]"; if (-not $u) { $u = 'admin' }
    $e = Ask $AdminEmail "管理员邮箱（用于登录和找回密码）"; if (-not $e) { Fail "需要管理员邮箱" }
    $c = Ask $Company "公司名称 [直接回车用 测试公司]"; if (-not $c) { $c = '测试公司' }
    $pwArgs = @()
    if ($env:BOOTSTRAP_ADMIN_PASSWORD) { $pwArgs = @('-T', '-e', 'BOOTSTRAP_ADMIN_PASSWORD') }
    else { Write-Host "接下来请设置管理员密码（输入时不显示，需输入两次）：" }
    docker compose -p $Project run --rm @pwArgs -v "${PSScriptRoot}\keys\license.key:/run/license.key:ro" backend python scripts/bootstrap_install.py --admin-username $u --admin-email $e --private-key-file /run/license.key --max-users 50 --valid-to 2027-12-31 --company-name $c
    if ($LASTEXITCODE -ne 0) { Fail "初始化失败，请把上面的报错发给开发者" }
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'keys\.initialized'), (Get-Date -Format s), $Utf8)
}

Step "6/6 完成"
$appUrl = ((Get-Content .env | Where-Object { $_ -like 'APP_URL=*' }) -split '=', 2)[1]
Write-Host "网页地址：$appUrl" -ForegroundColor Green
Write-Host "本机收信查看（验证码、邀请邮件）：http://localhost:8025"
Write-Host "其他电脑打不开时，多半是 Windows 防火墙拦了端口 $port，见《部署说明.md》第 4 节。"
Write-Host "把访问地址告诉开发者，用来打对应的安卓安装包。"
if (-not $NoPause) { Read-Host "按回车退出" }
