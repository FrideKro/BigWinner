<!--
发版说明：每次打 tag 前更新本文件并提交，CI 的 release job 读取它作为 Release 正文。
以下为 v1.7.0 发版说明（覆盖 v1.6.1 之后至当前 HEAD 的变更）。
-->

## ⚠️ 升级注意

- **管理员登录名口径变更**：显示昵称与登录用户名已合并为单一「玩家名称」。应用启动时会自动幂等将历史库中 `username <> nickname` 的记录同步为 `username = nickname`（若存在重名冲突则跳过并告警）；若管理员此前账号名与显示昵称不同，升级后请使用原显示昵称登录
- **环境变量调整**：移除 `ADMIN_NICKNAME`，`ADMIN_USERNAME` 现同时作为初始管理员显示名称（支持中文）

## ✨ 新增

- **隐藏站点与未登录隐身守卫**：管理员控制台新增 `hide_site` 开关（默认关闭）。开启后对未登录访客剥离站点标题、描述、图标与 PWA 清单并输出 `noindex, nofollow`，`/robots.txt` 禁止抓取，品牌静态资源（`/manifest.json`、`/icon.svg`、`/apple-touch-icon.png`、`/icon-192.png`、`/icon-512.png`）返回 404；已登录管理员与有效分享短链 `/s/[code]` 正常使用
- **玩家名称统一与中文登录**：创建/修改玩家合并显示昵称与登录用户名为统一字段，支持中文登录并按 `LOWER(username)` 大小写不敏感唯一校验
- **移动端 PWA 交互组件**：新增 `BottomSheet`、`ScoreKeypad`、`PullToRefresh`、`PwaInstallBanner`、`SegmentedControl` 与触感反馈等交互组件及 Service Worker 支持

## ♻️ 优化

- **现代黑金牌桌 UI 重设计**：全面更新总榜、流水、看板、管理员控制台、分享战报、登录页及弹窗组件视觉样式，并同步调整 `manifest.json` 主题配置
