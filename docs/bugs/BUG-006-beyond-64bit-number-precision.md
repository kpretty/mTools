# BUG-006 超出 64 位范围的高精度数字静默丢精度

| 字段 | 内容 |
| --- | --- |
| 优先级 | P3（一般；PRD 仅验收 64 位整数无损） |
| 类型 | 数据精度 / 健壮性 |
| 模块 | 后端 `tool-json-format`（格式化 / JSONPath） |
| 状态 | Fixed |
| 回归验证 | 2026-12-30 通过（见 [回归报告](../qa/regression-2026-12-30.md)） |
| 发现日期 | 2026-12-30 |
| 发现版本 | mTools v0.1.0（Tauri debug，`pnpm tauri dev`） |

## 问题描述

PRD §6.2 验收的 64 位整数（i64/u64 边界）已验证无损；但超出该范围的数字会被 `serde_json` 按 `f64` 解析并静默改写表示形式，无任何提示。

## 复现步骤

1. 打开「JSON 格式化与筛选」，输入：

```json
{"big":123456789012345678901234567890,"fp":0.1234567890123456789}
```

2. 查看右侧输出。

## 实际结果

```json
{
  "big": 1.2345678901234568e+29,
  "fp": 0.12345678901234568
}
```

- 30 位整数 `123456789012345678901234567890` 被改写为科学计数法且有效数字丢失。
- 19 位小数 `0.1234567890123456789` 被舍入为 17 位有效数字。
- 无任何错误或警告。

## 期望结果

- 保留原始数字字面量（`arbitrary_precision`），或至少给出明确提示/错误，说明超出 64 位整数/浮点精度范围。

## 影响

- 128 位数字型 ID、超过 u64 的雪花 ID、高精度金额/坐标等场景会静默失真；当前行为可能被用户误认为无损存储。

## 定位

- 工作区 `serde_json` 仅启用 `preserve_order`：[Cargo.toml:18](../../Cargo.toml#L18)
- 格式化直接 `serde_json::from_str::<Value>`：[crates/tools/tool-json-format/src/lib.rs:165](../../crates/tools/tool-json-format/src/lib.rs#L165)
- JSONPath 解析同样直接 `from_str::<Value>`：[crates/tools/tool-json-format/src/lib.rs:273](../../crates/tools/tool-json-format/src/lib.rs#L273)

## 修复建议

1. 评估为 `serde_json` 开启 `arbitrary_precision` 特性：可完整保留超出 u64/i64 与高精度小数的字面量；需回归 `serde_json_path`、`similar` diff 与 `Value::Number` 相关代码的兼容性。
2. 若不开启该特性，则在检测到原始文本中的数字超出范围时给出警告（例如「检测到超出 64 位精度的数字，已按浮点数处理」），并在 README/PRD 中明确限制。
3. JSON 对比模块（`tool-json-diff`）使用同一 `serde_json` 配置，需一并验证。

## 验收标准

- [ ] 明确决定并记录处理策略（无损保留 / 提示告警 / 文档声明）。
- [ ] 若开启 `arbitrary_precision`：上述输入输出与原文一致，且现有 64 位整数、排序、JSONPath、Diff 全部单测通过。
- [ ] 若不开启：至少输出可见警告，且 PRD/README 说明精度边界。
