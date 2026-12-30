# BUG-014 JSONPath 语法速查浮层不支持点击空白 / Esc 关闭

| 字段 | 内容 |
| --- | --- |
| 优先级 | P3（一般） |
| 类型 | 体验问题 |
| 模块 | `json-formatter`（JSON 格式化与筛选） |
| 状态 | Fixed |
| 回归验证 | 2026-12-30 通过（见 [回归报告](../qa/regression-2026-12-30.md)） |
| 发现日期 | 2026-12-30 |
| 发现版本 | mTools v0.1.0（Tauri debug，`pnpm tauri dev`） |
| 验证方式 | 源码审查（未单独在 UI 中验证关闭方式，可人工复核） |

## 问题描述

点击 JSONPath 输入框右侧 `?` 按钮打开的「常用 JSONPath 语法速查」浮层，目前只能通过以下方式关闭：再次点击 `?` 按钮、点击浮层右上角 `X`、点击任意示例（选择后自动关闭）。点击浮层外部空白区域或按 `Esc` 均不会关闭浮层，浮层会持续遮挡右侧输出区域。

## 复现步骤

1. 打开「JSON 格式化与筛选」，点击 JSONPath 栏右侧 `?` 按钮打开速查浮层。
2. 点击浮层外的任意空白区域，或按 `Esc`。

## 实际结果

- 浮层保持打开（`cheatsheetOpen` 仅由 `?` 按钮、`X` 按钮、示例点击三处更新）。
- 浮层绝对定位于右侧面板，`w-[360px]`，会遮挡下方输出编辑区。

## 期望结果

- 点击浮层外部任意区域自动关闭；按 `Esc` 关闭；关闭后焦点回到 `?` 触发器。

## 定位

- 浮层开关状态与 `?` 按钮：[src/modules/json-formatter/index.tsx:541](../../src/modules/json-formatter/index.tsx#L541) – [:550](../../src/modules/json-formatter/index.tsx#L550)
- 浮层渲染：[src/modules/json-formatter/index.tsx:607](../../src/modules/json-formatter/index.tsx#L607) – [:665](../../src/modules/json-formatter/index.tsx#L665)（无 backdrop / outside-click / keydown 处理）

## 修复建议

- 在 `cheatsheetOpen` 为 true 时监听 `mousedown`（判断 `ref.current.contains(target)`）与 `keydown(Escape)` 关闭浮层；或复用一个通用 Popover 组件（与 json-diff「选项」浮层一起统一处理外部点击关闭）。
- 给 `?` 按钮补 `aria-expanded` / `aria-haspopup`，浮层加 `role="dialog" aria-label="JSONPath 语法速查"`。

## 验收标准

- [ ] 点击浮层外部或按 Esc 均可关闭速查浮层。
- [ ] 点击 `?`、`X`、示例的原有打开/关闭/填入行为不变。
- [ ] 与「选项」浮层交互方式保持一致。
