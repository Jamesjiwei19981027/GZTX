# Windows 测试服务器离线部署包

这里是离线部署包的模板，`__VERSION__`、`__PKG__` 是占位符，打包时会自动替换。

- 打包（开发机，仓库根目录）：`powershell -ExecutionPolicy Bypass -File deploy\windows\build-package.ps1`
  产物在仓库同级的 `gongzuotix-release\lanbitou-deploy-<日期>\` 及同名 .zip（约 0.5GB）。
- 目标机安装：双击包里的 `安装.bat`，或把 `给AI的部署指令.md` 里的指令块交给 AI 执行。
- 包内不含任何密钥；数据库口令、登录密钥、授权密钥都在目标机安装时生成。AI 模型配置 `igrok.env` 由使用者自己放入包目录。
- 改了 `install.ps1` 后，发布前要在干净环境（或另起项目名和端口）完整装一遍验证。
