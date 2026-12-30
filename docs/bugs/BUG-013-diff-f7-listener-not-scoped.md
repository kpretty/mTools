# BUG-013 F7 / ⇧F7 监听未限定激活模块

| 字段 | 内容 |
| --- | --- |
| 优先级 | P3（一般） |
| 类型 | 功能缺陷（快捷键作用域） |
| 模块 | `json-diff` |
| 状态 | Fixed |
| 回归验证 | 2026-12-30 通过（见 [回归报告](../qa/regression-2026-12-30.md)） |
| 发现日期 | 2026-12-30 |
| 发现版本 | mTools v0.1.0（Tauri debug，`pnpm tauri dev`） |
| 验证方式 | 源码审查（本环境无法注入键盘事件，需实机键盘复核） |

## 问题描述

`json-diff` 在组件顶层注册了全局 `window` 的 `keydown` 监听处理 `F7` / `Shift+F7`。由于 Shell 会把已打开的工具标签常驻挂载（仅 `display: none` 隐藏），当用户停留在首页或其他工具（如「JSON 格式化与筛选」）时，按 F7/⇧F7 仍会触发隐藏的对比模块执行 `jumpNextHunk` / `jumpPrevHunk`，悄悄改变其当前差异索引，并导致之后回到对比页时高亮位置与预期不符。

PRD §4.2.1 将 F7/⇧F7 定义为对比模块的「上一处/下一处差异」快捷键，其作用域应限于对比模块处于激活状态。

## 复现步骤

1. 打开「JSON 智能对比」，输入多组差异（如示例，计数 `1 / 3`）。
2. 切换到「JSON 格式化与筛选」标签（或返回首页），保持对比标签在后台打开。
3. 按 `F7` 两次。
4. 切回「JSON 智能对比」标签，观察差异计数。

## 实际结果（源码推断）

- 隐藏的对比模块仍响应 F7，当前差异索引已从 `1 / 3` 变为 `3 / 3`（甚至触发对隐藏容器 `scrollIntoView`）。

## 期望结果

- 仅当 `json-diff` 为当前激活标签时，F7/⇧F7 才生效；首页与格式化页按 F7 不应影响对比模块状态。

## 定位

- `keydown` 监听：[src/modules/json-diff/index.tsx:172](../../src/modules/json-diff/index.tsx#L172) – [:186](../../src/modules/json-diff/index.tsx#L186)（`if (e.key === "F7")` 在 175 行），依赖仅有 `jumpPrevHunk/jumpNextHunk`，未感知激活状态。
- 常驻挂载：[src/shell/ShellLayout.tsx:329](../../src/shell/ShellLayout.tsx#L329) – [:358](../../src/shell/ShellLayout.tsx#L358)（所有打开的工具标签均保持挂载，仅 `display` 切换）。

## 修复建议

1. 由 Shell 通过 prop/context 传入 `isActive`，在监听中 `if (!isActive) return;`；或将监听注册到激活模块的容器上而非 `window`。
2. 同理排查其他全局键盘监听（如 `mtools:copy-result` 已按 `activeTab` 分发，无此问题）。

## 验收标准

- [ ] 首页或格式化页按 F7/⇧F7 不改变对比模块的差异索引。
- [ ] 对比页处于激活状态时 F7/⇧F7 正常跳转与回绕。
- [ ] 关闭对比标签后监听被移除。
