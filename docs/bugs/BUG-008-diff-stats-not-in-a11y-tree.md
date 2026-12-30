# BUG-008 对比结果统计与状态文本未暴露到无障碍树

| 字段 | 内容 |
| --- | --- |
| 优先级 | P3（一般） |
| 类型 | 无障碍（读屏可读性） |
| 模块 | `json-diff`（JSON 智能对比） |
| 状态 | Fixed |
| 回归验证 | 2026-12-30 通过（见 [回归报告](../qa/regression-2026-12-30.md)） |
| 发现日期 | 2026-12-30 |
| 发现版本 | mTools v0.1.0（Tauri debug，`pnpm tauri dev`） |

## 问题描述

JSON 对比结果头部的关键状态信息（「对比结果」、「+N 新增 / -M 删除 / ~K 修改」、「完全一致 / 两个 JSON 语义完全一致…」、「纯文本 Git Diff 降级模式」）未出现在 WebKit 无障碍树中，屏幕阅读器只能读到差异导航计数 `1 / 1`。

## 复现步骤

1. 打开「JSON 智能对比」，输入 `{"a":1}` 与 `{"a":2}`。
2. 读取该窗口的无障碍树（元素总数 63，未被截断）。

## 实际结果

- AX 树仅有 `AXStaticText "1 / 1"`；不存在「对比结果」、「+1 新增」、「-0 删除」、「~1 修改」等节点。
- 相同现象在非法 JSON 状态下反而能看到「对比结果」文本；有效结果状态下统计徽章整体缺失于 AX 树（可能是内联 flex/span 结构导致 WebKit 未映射）。

## 期望结果

- 统计与状态具备可读文本，并通过 `role="status"` / `aria-live="polite"` 在结果变化时被读屏器播报，例如「新增 1 行，删除 0 行，修改 1 行」。

## 定位

- 统计徽章渲染：[src/modules/json-diff/index.tsx:589](../../src/modules/json-diff/index.tsx#L589) – [:618](../../src/modules/json-diff/index.tsx#L618)（`+{result.stats.added} 新增` 在 597 行、`-...删除` 606 行、`~...修改` 615 行）。
- 语义一致提示：[src/modules/json-diff/index.tsx:570](../../src/modules/json-diff/index.tsx#L570) – [:586](../../src/modules/json-diff/index.tsx#L586)。
- 降级徽章：[src/modules/json-diff/index.tsx:556](../../src/modules/json-diff/index.tsx#L556)。

## 修复建议

1. 将统计容器设为 `role="status" aria-live="polite"`，并提供完整的 `aria-label`（如 `新增 1 行，删除 0 行，修改 1 行`）。
2. 将各徽章从纯 `<span>` 视觉块改为语义化文本节点（必要时用 `<output>`），避免 WebKit 忽略。
3. 为「完全一致」「语义一致」状态补充 `role="status"`，确保由差异切换为一致时能被播报。

## 验收标准

- [ ] 无障碍树中可读取「对比结果」及统计（新增/删除/修改数量）与一致状态文本。
- [ ] 结果变化时 VoiceOver 能播报最新统计。
- [ ] 视觉样式保持不变。
