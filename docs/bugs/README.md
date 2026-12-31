# mTools Bug 单索引

- 测试日期：2026-12-30（JSON 工具，BUG-001 ~ BUG-014）；2026-12-31（SQL 美化，BUG-015 ~ BUG-018）
- 被测版本：mTools v0.1.0 / v0.2.0（Tauri v2 debug 构建，`pnpm tauri dev`）
- 完整测试报告：[docs/qa/test-report-2026-12-30.md](../qa/test-report-2026-12-30.md)
- 回归验证：[docs/qa/regression-2026-12-30.md](../qa/regression-2026-12-30.md)（2026-12-30，14 / 14 通过，状态已更新为 Fixed）
- 状态约定：`Open` / `In Progress` / `Fixed` / `Won't Fix`
- 优先级：`P1` 阻断 / `P2` 重要 / `P3` 一般

## 问题列表

| 编号 | 优先级 | 类型 | 模块 | 标题 | 状态 |
| --- | --- | --- | --- | --- | --- |
| [BUG-001](./BUG-001-jsonpath-smart-quotes.md) | P2 | 功能缺陷 | json-formatter | JSONPath 输入框智能引号替换导致合法表达式解析失败 | Fixed |
| [BUG-002](./BUG-002-home-card-nested-button-a11y.md) | P2 | 无障碍 | shell / HomeDashboard | 首页模块卡片无障碍激活命中收藏星标 | Fixed |
| [BUG-003](./BUG-003-tab-nested-close-button-a11y.md) | P2 | 无障碍 | shell / ShellLayout | 顶部标签页无障碍激活命中关闭按钮 | Fixed |
| [BUG-004](./BUG-004-diff-autocompare-toggle-ineffective.md) | P2 | 功能缺陷 | json-diff | 「粘贴后自动触发对比」开关无效 | Fixed |
| [BUG-005](./BUG-005-indent-switch-while-minified.md) | P3 | 体验问题 | json-formatter | 压缩模式下切换缩进无即时效果 | Fixed |
| [BUG-006](./BUG-006-beyond-64bit-number-precision.md) | P3 | 数据精度 | tool-json-format | 超出 64 位范围的高精度数字静默丢精度 | Fixed |
| [BUG-007](./BUG-007-diff-single-side-error-banner.md) | P3 | 体验问题 | json-diff | 仅填写一侧 JSON 时立即报红错误 | Fixed |
| [BUG-008](./BUG-008-diff-stats-not-in-a11y-tree.md) | P3 | 无障碍 | json-diff | 对比结果统计与状态文本未暴露到无障碍树 | Fixed |
| [BUG-009](./BUG-009-toggle-buttons-missing-aria-state.md) | P3 | 无障碍 | 全局 | 状态类按钮缺少 aria-pressed / aria-checked | Fixed |
| [BUG-010](./BUG-010-jsonpath-input-missing-label.md) | P3 | 无障碍 | json-formatter | JSONPath 输入框缺少可访问名称 | Fixed |
| [BUG-011](./BUG-011-error-banner-missing-aria-live.md) | P3 | 无障碍 | json-formatter / json-diff | 错误提示缺少 role="alert" / aria-live | Fixed |
| [BUG-012](./BUG-012-copy-result-shortcut-missing-in-diff.md) | P3 | 功能缺口 | json-diff | ⌘⇧C 复制结果快捷键在对比模块未实现 | Fixed |
| [BUG-013](./BUG-013-diff-f7-listener-not-scoped.md) | P3 | 功能缺陷 | json-diff | F7 / ⇧F7 监听未限定激活模块 | Fixed |
| [BUG-014](./BUG-014-jsonpath-cheatsheet-outside-close.md) | P3 | 体验问题 | json-formatter | JSONPath 语法速查浮层不支持点击空白 / Esc 关闭 | Fixed |
| [BUG-015](./BUG-015-sql-validator-duplicate-select-keyword.md) | P2 | 功能缺陷 | sql-formatter | SQL 语法校验漏报重复 SELECT 关键字 | Fixed |
| [BUG-016](./BUG-016-sql-validator-where-missing-lhs.md) | P2 | 功能缺陷 | sql-formatter | SQL 语法校验漏报 WHERE 条件缺少左操作数 | Fixed |
| [BUG-017](./BUG-017-sql-complex-alias-tab-alignment.md) | P2 | 功能缺陷 | sql-formatter | 复杂 SELECT 表达式的 AS 别名列未对齐 | Fixed |
| [BUG-018](./BUG-018-sql-keyword-toggle-button-label-mismatch.md) | P3 | 体验问题 | sql-formatter | 关键词大小写切换按钮文案与实际转换方向不一致 | Fixed |

## 复现环境说明

- 本次测试通过 macOS 无障碍树（Accessibility API）驱动 GUI、系统 `Edit → Paste` 真实粘贴、`pbpaste` 校验剪贴板、WKWebView `localStorage` 数据库校验偏好持久化。
- 无法截取透明毛玻璃窗口画面，因此视觉类问题（配色、模糊、高亮样式）未纳入本批 Bug 单，建议人工目检。
- 无法向 `mtools-app` 注入键盘事件，快捷键类条目（BUG-012 / BUG-013）来自源码审查 + 等效按钮验证路径，已在各自单内标明。

## 新建 Bug 单规范

- 文件名：`BUG-0xx-<简短英文 slug>.md`
- 必填字段：优先级、类型、模块、状态、发现日期、发现版本、复现步骤、实际结果、期望结果、定位（附源码行号链接）、修复建议、验收标准。
- 新建后在本索引表格登记一行。
