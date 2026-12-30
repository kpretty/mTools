# BUG-004 「粘贴后自动触发对比」开关无效

| 字段 | 内容 |
| --- | --- |
| 优先级 | P2（中） |
| 类型 | 功能缺陷（选项失效） |
| 模块 | `json-diff`（JSON 智能对比） |
| 状态 | Fixed |
| 回归验证 | 2026-12-30 通过（见 [回归报告](../qa/regression-2026-12-30.md)） |
| 发现日期 | 2026-12-30 |
| 发现版本 | mTools v0.1.0（Tauri debug，`pnpm tauri dev`） |

## 问题描述

「选项」浮层中的「粘贴后自动触发对比」复选框（`autoCompareOnPaste`）关闭后，输入变化仍会自动重新计算对比结果，用户感知不到该选项有任何效果。

## 复现步骤

1. 打开「JSON 智能对比」→ 点击「选项」。
2. 取消勾选「粘贴后自动触发对比」：无障碍树中复选框值由 `1` 变为 `0`。
3. 清空两侧，输入 `{"a":1}` 与 `{"a":2}`。
4. 观察差异计数与结果区。

## 实际结果

- 差异自动刷新，计数由 `0 / 0` 变为 `1 / 1`，结果行正常展示，与开启该选项时完全一致。
- 重新打开选项，复选框仍为未勾选 `0`（状态持久化正常，但行为未变）。

## 期望结果

二选一，保证 UI 与行为一致：

- 方案 A（符合当前文案）：关闭后不自动触发对比，用户需手动点击「对比」按钮（或提供「立即对比」操作）。
- 方案 B（保留自动对比）：将该选项改名/改说明为「粘贴后立即对比（跳过 140ms 防抖）」，或直接移除无效选项。

## 原因分析

- `runDiff` 只在两处被调用：`onPaste`（受 `prefs.autoCompareOnPaste` 控制）与响应式 `useEffect`（[json-diff/index.tsx:151](../../src/modules/json-diff/index.tsx#L151)）。后者在 `leftInput / rightInput / runDiff` 变化时总会以 140ms 防抖重新执行 `runDiff`，未判断 `autoCompareOnPaste`，因此关闭选项后粘贴/输入仍会自动对比。
- 复选框绑定：[json-diff/index.tsx:378](../../src/modules/json-diff/index.tsx#L378)；`onPaste` 判断在 [json-diff/index.tsx:515](../../src/modules/json-diff/index.tsx#L515) 与 [:532](../../src/modules/json-diff/index.tsx#L532)。

## 修复建议

- 若采用方案 A：响应式 effect 内增加 `if (!prefs.autoCompareOnPaste) return;`，并在工具栏提供显式「对比」按钮（或让「粘贴后自动触发对比」关闭时仅通过按钮触发）。
- 若采用方案 B：修改文案为「粘贴后立即对比（减少防抖等待）」，并在 tooltip 中说明输入变化始终实时对比；同步更新 PRD。

## 验收标准

- [ ] 关闭开关后修改两侧输入，不会自动刷新对比结果（或按最终采用方案修改后的文案与实际行为一致）。
- [ ] 重新开启开关后恢复自动对比。
- [ ] 选项状态持久化到 `mtools:prefs:json-diff`。
