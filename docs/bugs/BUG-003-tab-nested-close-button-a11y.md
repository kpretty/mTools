# BUG-003 顶部标签页无障碍激活命中关闭按钮

| 字段 | 内容 |
| --- | --- |
| 优先级 | P2（中） |
| 类型 | 无障碍（ARIA / VoiceOver） |
| 模块 | `shell` / `ShellLayout` |
| 状态 | Fixed |
| 回归验证 | 2026-12-30 通过（见 [回归报告](../qa/regression-2026-12-30.md)） |
| 发现日期 | 2026-12-30 |
| 发现版本 | mTools v0.1.0（Tauri debug，`pnpm tauri dev`） |
| 环境 | macOS 27.3.0 arm64，WKWebView |

## 问题描述

顶部工具栏的工具标签页使用 `div[role="tab"]` 并在内部嵌套关闭按钮 `<button>`（X）。无障碍树只暴露一个 `AXRadioButton`（标签名），激活该标签会触发内层关闭逻辑，导致标签被关闭，而不是切换到该标签。关闭按钮本身也未单独暴露。

## 复现步骤

1. 通过命令面板打开「JSON 格式化与筛选」（或任意工具）。
2. 在顶部标签栏通过辅助功能 AXPress 激活该标签（`AXRadioButton "JSON 格式化与筛选"`）。
3. 观察标签栏与页面。

## 实际结果

- 标签被移除；若仅剩这一个标签则回到首页（`tabs=[]`，标题「mTools 开发工作台」）。
- 多标签场景下，激活当前标签会关闭当前标签并按 `closeTab` 规则切到相邻标签；激活非当前标签同样将其关闭，而不是切换。
- 无障碍树中标签只有 `AXRadioButton`，关闭按钮无独立节点。

## 期望结果

- 激活标签应切换到该工具并保持标签存在；关闭按钮应为独立的可聚焦元素（名称为「关闭标签」或「关闭 <工具名>」）。

## 影响

- 屏幕阅读器 / 辅助技术用户无法切换标签，且会误关闭正在使用的工具标签（该工具内未清空的输入会随卸载而丢失）。
- 鼠标点击标签主体可正常切换（源码 `onClick={() => setActiveTab(toolId)}`），键盘可通过 Tab 聚焦 div 后 Enter？——注：`div[role=tab]` 仅监听 onClick，无 `onKeyDown`，键盘 Enter 也不可直接激活，存在同类可访问性问题。

## 定位

- 标签容器：`div role="tab" aria-selected={isActive} onClick={() => setActiveTab(toolId)}` — [src/shell/ShellLayout.tsx:215](../../src/shell/ShellLayout.tsx#L215)（`role="tab"` 在 217 行，`aria-selected` 在 218 行）
- 嵌套关闭按钮：`<button title="关闭标签 (⌘W)" onClick={(e) => { e.stopPropagation(); closeTab(toolId); }}>` — [src/shell/ShellLayout.tsx:240](../../src/shell/ShellLayout.tsx#L240)（`closeTab` 在 245 行）

## 修复建议

1. 将标签改为同级结构：`<button role="tab">` 负责切换 + 兄弟节点 `<button aria-label="关闭 <工具名>">` 负责关闭，外层容器仅做布局，不承担 `role="tab"` 的交互语义。
2. 为标签切换按钮补 `onKeyDown`（Enter/Space）或直接使用原生 `<button>`。
3. 外层容器可加 `role="tablist"`。

## 验收标准

- [ ] 无障碍树中每个标签包含两个独立可操作元素：切换标签 + 关闭标签。
- [ ] AXPress / VoiceOver 激活切换元素后标签保持并激活；激活关闭元素仅关闭对应标签。
- [ ] 键盘可 Tab 到标签并 Enter/Space 切换。
