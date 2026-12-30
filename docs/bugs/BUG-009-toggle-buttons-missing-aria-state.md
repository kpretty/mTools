# BUG-009 状态类按钮缺少 aria-pressed / aria-checked

| 字段 | 内容 |
| --- | --- |
| 优先级 | P3（一般） |
| 类型 | 无障碍（状态可感知） |
| 模块 | 全局（shell + json-formatter + json-diff） |
| 状态 | Fixed |
| 回归验证 | 2026-12-30 通过（见 [回归报告](../qa/regression-2026-12-30.md)） |
| 发现日期 | 2026-12-30 |
| 发现版本 | mTools v0.1.0（Tauri debug，`pnpm tauri dev`） |

## 问题描述

多个开关/分段选择控件仅通过 `data-active` 控制高亮样式，没有向辅助技术暴露当前选中/开启状态（无 `aria-pressed` / `aria-checked` / `aria-selected`）。无障碍树中这些控件只是一组普通 `AXButton`，无法分辨当前激活项。

## 涉及控件

| 模块 | 控件 | 文件 |
| --- | --- | --- |
| 全局 | 主题切换（跟随系统 / 浅色 / 深色） | [src/shell/ShellLayout.tsx:279](../../src/shell/ShellLayout.tsx#L279) 起 |
| json-formatter | 缩进方式（2 空格 / 4 空格 / Tab） | [src/modules/json-formatter/index.tsx:321](../../src/modules/json-formatter/index.tsx#L321) |
| json-formatter | 按 Key 排序、粘贴自动格式化 | [src/modules/json-formatter/index.tsx:342](../../src/modules/json-formatter/index.tsx#L342)、[:352](../../src/modules/json-formatter/index.tsx#L352) |
| json-formatter | 单条解包 | [src/modules/json-formatter/index.tsx:528](../../src/modules/json-formatter/index.tsx#L528) |
| json-diff | 不严格模式 / 严格模式 | [src/modules/json-diff/index.tsx:250](../../src/modules/json-diff/index.tsx#L250) |
| json-diff | 并排 / 行内 | [src/modules/json-diff/index.tsx:282](../../src/modules/json-diff/index.tsx#L282) |
| json-diff | 仅看差异（foldUnchanged） | [src/modules/json-diff/index.tsx:623](../../src/modules/json-diff/index.tsx#L623) |

## 复现步骤

1. 打开「JSON 格式化与筛选」。
2. 读取无障碍树中的「按 Key 排序」「粘贴自动格式化」「2 空格」等按钮。
3. 点击切换「按 Key 排序」开启/关闭，再次读取树。

## 实际结果

- 按钮节点无 `selected` / `checked` / pressed 状态，前后无障碍树无差别；只能靠视觉样式判断当前是否开启。

## 期望结果

- 开关型按钮使用 `aria-pressed={active}`；分段单选组使用 `role="radiogroup"` + `role="radio" aria-checked`（或 `<button aria-pressed>`）；主题切换同理。
- 无障碍树中可读取当前激活状态。

## 修复建议

按语义分别处理：

- 互斥单选（缩进、不严格/严格、并排/行内、主题）：外层 `role="radiogroup" aria-label`，子项 `role="radio" aria-checked={...}`（或原生 `<input type="radio">`）。
- 布尔开关（按 Key 排序、粘贴自动格式化、单条解包、仅看差异）：`aria-pressed={...}`。
- 无需改变现有 `data-active` 样式实现。

## 验收标准

- [ ] 上述每个控件在开启/选中时，无障碍状态与 UI 高亮一致，切换后同步更新。
- [ ] VoiceOver 朗读时能播报「已选中/未选中」「按下/未按下」。
