<!--
发版说明：每次打 tag 前更新本文件并提交，CI 的 release job 读取它作为 Release 正文。
以下为 v1.6.1 发版说明（覆盖 v1.6.0 之后至当前 HEAD 的变更）。
-->

## ♻️ 优化

- **登录页极简化**：移除 `/login` 页面的「大赢家」站点名称、Logo、副标题与底部版权标识，精简表单文案并采用居中卡片布局
- **隐藏登录页业务元信息**：新增登录页独立元数据配置，标题收口为「登录」，清除 `description`、`manifest`、`icons` 与 `appleWebApp` 关联并设置禁止搜索引擎索引（`noindex, nofollow`）
