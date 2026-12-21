# MoonDock 支持与赞助配置目录

本目录文件托管于 `shuoshuo1234/moondock` 仓库的 `main` 分支，MoonDock 桌面端会通过 **GitHub Raw + 用户已配置的国内加速前缀** 静默拉取并做 1 小时本地缓存。

## 如何免发版实时更新赞助二维码与名单

1. 将你的收款码图片上传到本目录，例如：
   * `support/qr-wechat.png`
   * `support/qr-alipay.png`
2. 直接在 GitHub 网页端编辑 `support/support.json`：
   * 把对应渠道的 `image_url` 填为：
     `https://raw.githubusercontent.com/shuoshuo1234/moondock/main/support/qr-wechat.png`
   * 在 `sponsors` 数组顶部追加新的致谢记录：
     ```json
     {
       "name": "一位匿名朋友",
       "tier": "coffee",
       "badge": "☕ ×2",
       "message": "语音与图坊体验很顺手！",
       "date": "2026-12-21"
     }
     ```
     其中 `tier` 支持 `"patron"`（长期 / 特别支持，双列微抬升卡片）与 `"coffee"`（咖啡支持，紧凑清单）。
3. 提交到 `main` 分支即可生效，无需重新打包 MoonDock 客户端。

## 启用桌面端内置 GitHub 登录反馈（可选）

1. 在 GitHub Developer Settings 创建一个 **GitHub App** 或 **OAuth App**，勾选 **Enable Device Flow**（无需回调公网地址，无需 `client_secret`）。
2. 将生成的 `Client ID` 填入 `support/support.json` 的 `github_oauth_client_id` 字段并提交，所有客户端即可自动解锁「浏览器一键授权 → 桌面端直接提 Issue 与查看回复」。
3. 未填写 `github_oauth_client_id` 时，用户仍可通过「一键复制脱敏诊断信息并打开浏览器提交」无缝反馈。
