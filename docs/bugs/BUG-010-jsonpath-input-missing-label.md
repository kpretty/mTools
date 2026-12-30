# BUG-010 JSONPath 输入框缺少可访问名称

| 字段 | 内容 |
| --- | --- |
| 优先级 | P3（一般） |
| 类型 | 无障碍（表单标签） |
| 模块 | `json-formatter`（JSON 格式化与筛选） |
| 状态 | Fixed |
| 回归验证 | 2026-12-30 通过（见 [回归报告](../qa/regression-2026-12-30.md)） |
| 发现日期 | 2026-12-30 |
| 发现版本 | mTools v0.1.0（Tauri debug，`pnpm tauri dev`） |

## 问题描述

JSONPath 筛选输入框在无障碍树中只有空的 `AXTextField`（title 为空），`placeholder` 未被映射为可访问名称，也没有关联的 `<label>` 或 `aria-label`。读屏器聚焦该输入框时无法得知其用途。

## 复现步骤

1. 打开「JSON 格式化与筛选」。
2. 读取无障碍树中右侧筛选栏的输入框。

## 实际结果

- 节点为 `AXTextField`，无标题、无描述；仅可见 `placeholder="输入 JSONPath 筛选，例如 $.store.book[*].author"`。

## 期望结果

- 输入框具备可访问名称，例如 `aria-label="JSONPath 筛选表达式"`（或关联 `<label>`），读屏器可播报其用途与示例。

## 定位

- [src/modules/json-formatter/index.tsx:509](../../src/modules/json-formatter/index.tsx#L509) – [:514](../../src/modules/json-formatter/index.tsx#L514)（`<input value={jsonPath} placeholder="输入 JSONPath 筛选，例如 $.store.book[*].author" ... />`）

## 修复建议

- 为该 `<input>` 增加 `aria-label="JSONPath 筛选表达式"`，必要时加 `aria-describedby` 指向语法提示；同时给输入框右侧「清空 JSONPath」按钮补 `aria-label`（目前仅有 `title`）。

## 验收标准

- [ ] 无障碍树中 JSONPath 输入框具有非空名称，VoiceOver 可朗读其用途。
- [ ] 清空 JSONPath 按钮具有可读名称。
