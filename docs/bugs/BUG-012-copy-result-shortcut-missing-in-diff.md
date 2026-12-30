# BUG-012 ⌘⇧C 复制结果快捷键在 JSON 对比模块未实现

| 字段 | 内容 |
| --- | --- |
| 优先级 | P3（一般） |
| 类型 | 功能缺口（快捷键） |
| 模块 | `json-diff` / `shell` |
| 状态 | Fixed |
| 回归验证 | 2026-12-30 通过（见 [回归报告](../qa/regression-2026-12-30.md)） |
| 发现日期 | 2026-12-30 |
| 发现版本 | mTools v0.1.0（Tauri debug，`pnpm tauri dev`） |
| 验证方式 | 源码审查 + 等效按钮验证（本环境无法注入键盘事件，需实机键盘复核） |

## 问题描述

PRD §5 要求 `Cmd/Ctrl + Shift + C` 复制当前结果。Shell 全局快捷键会广播 `mtools:copy-result` 事件，但只有 `json-formatter` 监听了该事件；在「JSON 智能对比」模块按 ⌘⇧C 不会产生任何效果，对比模块也没有任何「复制结果」按钮。

## 复现步骤

1. 打开「JSON 智能对比」，输入两段有差异的 JSON。
2. 按 `⌘⇧C`（macOS）。
3. 检查剪贴板。

## 实际结果

- 无任何响应，剪贴板不变化。
- 源码中 `mtools:copy-result` 的监听仅存在于 `src/modules/json-formatter/index.tsx`。

## 期望结果

- 在对比模块按 `⌘⇧C` 复制当前对比结果（格式由产品定义，例如完整 diff 文本 / 差异摘要），最好同时提供工具条「复制」按钮与「已复制」反馈，行为与格式化模块一致。

## 定位

- Shell 全局快捷键分发：[src/shell/ShellLayout.tsx:168](../../src/shell/ShellLayout.tsx#L168) – [:177](../../src/shell/ShellLayout.tsx#L177)（`mtools:copy-result` 在 172 行）
- 格式化模块监听：[src/modules/json-formatter/index.tsx:214](../../src/modules/json-formatter/index.tsx#L214) – [:225](../../src/modules/json-formatter/index.tsx#L225)
- 对比模块（`src/modules/json-diff/index.tsx`）无 `mtools:copy-result` 监听、无复制按钮。

## 修复建议

1. 在 `json-diff` 中监听 `mtools:copy-result`，将对比结果序列化为纯文本复制（建议格式：带 `+`/`-`/`~` 行前缀的 unified diff 或并排文本）。
2. 工具栏增加「复制结果」按钮，提供 1.6s「已复制」状态反馈（可复用格式化模块交互）。
3. 若产品决定对比模块不需要复制，则在 PRD 中明确该快捷键适用范围，避免验收歧义。

## 验收标准

- [ ] JSON 对比页按 ⌘⇧C 后剪贴板写入当前对比结果，并有可见反馈。
- [ ] 格式化页原有复制快捷键行为不变。
- [ ] 未打开任何工具/位于首页时按快捷键无副作用。
