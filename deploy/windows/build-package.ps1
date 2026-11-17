# 烂笔头 测试服务器离线部署包 一键打包（在开发机仓库根目录运行）
# 用法：powershell -ExecutionPolicy Bypass -File deploy\windows\build-package.ps1 [-OutDir E:\workspace\gongzuotix-release] [-NoZip]
# 产物：<OutDir>\lanbitou-deploy-<日期>\ 及同名 .zip。包内不含任何密钥，igrok.env 由使用者自己放入。
param(
    [string]$OutDir = '',
    [switch]$NoZip
)
$ErrorActionPreference = 'Continue'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location -LiteralPath $Repo
if (-not $OutDir) { $OutDir = Join-Path (Split-Path $Repo -Parent) 'gongzuotix-release' }
function Fail($t) { Write-Host "打包中止：$t" -ForegroundColor Red; exit 1 }

$commit = (git rev-parse --short HEAD).Trim()
if (git status --porcelain --untracked-files=no) { Write-Host "注意：工作区有未提交改动，镜像会包含这些改动，但版本号只记提交 $commit" -ForegroundColor Yellow }
$date = Get-Date -Format 'yyyyMMdd'
$Version = "$date-$commit"
$Pkg = "lanbitou-deploy-$date"
$Dest = Join-Path $OutDir $Pkg
if (Test-Path $Dest) { Fail "目标目录已存在：$Dest（请先改名或移走旧包）" }

Write-Host "== 1/4 构建镜像 $Version"
docker build -t "lanbitou/backend:$Version" -f backend/Dockerfile.prod backend
if ($LASTEXITCODE -ne 0) { Fail '后端镜像构建失败' }
docker build -t "lanbitou/frontend:$Version" -f frontend/Dockerfile.prod frontend
if ($LASTEXITCODE -ne 0) { Fail '前端镜像构建失败' }
foreach ($img in 'postgres:15-alpine', 'nginx:alpine', 'axllent/mailpit:v1.21') {
    docker image inspect $img *> $null
    if ($LASTEXITCODE -ne 0) { docker pull $img; if ($LASTEXITCODE -ne 0) { Fail "拉取 $img 失败" } }
}

Write-Host "== 2/4 复制文件"
New-Item -ItemType Directory -Force $Dest, "$Dest\images", "$Dest\keys", "$Dest\backups", "$Dest\certbot\conf", "$Dest\certbot\www", "$Dest\nginx", "$Dest\scripts" | Out-Null
foreach ($f in 'docker-compose.yml', 'install.ps1', '安装.bat', '部署说明.md', '给AI的部署指令.md') {
    $bytes = [IO.File]::ReadAllBytes((Join-Path $PSScriptRoot $f))
    $hasBom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
    $text = [Text.Encoding]::UTF8.GetString($bytes, $(if ($hasBom) { 3 } else { 0 }), $bytes.Length - $(if ($hasBom) { 3 } else { 0 }))
    $text = $text.Replace('__VERSION__', $Version).Replace('__PKG__', $Pkg)
    # 仓库按 .gitattributes 统一存 LF；Windows 的脚本和批处理改回 CRLF，cmd 对 LF 的 .bat 解析不可靠
    if ($f -match '\.(ps1|bat)$') { $text = ($text -replace "`r`n", "`n") -replace "`n", "`r`n" }
    [IO.File]::WriteAllText((Join-Path $Dest $f), $text, (New-Object Text.UTF8Encoding($hasBom)))
}
Copy-Item nginx\default.prod.conf "$Dest\nginx\"
Copy-Item -Recurse landing "$Dest\landing"
Copy-Item backend\scripts\bootstrap_install.py, backend\scripts\gen_license_keypair.py "$Dest\scripts\"

Write-Host "== 3/4 导出离线镜像（约 0.5GB）"
docker save -o "$Dest\images\lanbitou-images.tar" "lanbitou/backend:$Version" "lanbitou/frontend:$Version" postgres:15-alpine nginx:alpine axllent/mailpit:v1.21
if ($LASTEXITCODE -ne 0) { Fail '镜像导出失败' }

if (-not $NoZip) {
    Write-Host "== 4/4 压缩"
    Compress-Archive -Path $Dest -DestinationPath "$Dest.zip" -CompressionLevel Optimal
}
Write-Host "完成：$Dest" -ForegroundColor Green
Write-Host "发布前请按部署说明在一台干净环境（或另起项目名和端口）装一遍验证。"
