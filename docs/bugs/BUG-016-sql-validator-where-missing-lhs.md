# BUG-016 SQL 语法校验漏报 WHERE 条件缺少左操作数

| 字段 | 内容 |
| --- | --- |
| 优先级 | P2（中） |
| 类型 | 功能缺陷（语法校验漏报） |
| 模块 | `sql-formatter`（SQL 美化） |
| 状态 | Fixed |
| 发现日期 | 2026-12-31 |
| 发现版本 | mTools v0.2.0（Tauri debug，`pnpm tauri dev`） |
| 验证方式 | GUI 自动化（macOS Accessibility 树驱动 + 系统剪贴板核对 + 编辑菜单真实粘贴） |

## 问题描述

`WHERE` 条件以比较/算术运算符开头、缺少左操作数时（如 `WHERE = 1`），快速语法校验未报错，仍显示「语法正常」。校验器仅检查了「缺少右操作数」「逻辑运算符尾部/连续」等情况，未检查条件开头或逻辑运算符后直接出现运算符的情况。

## 复现步骤

1. 打开「SQL 美化」，清空编辑器。
2. 输入或粘贴以下 SQL：
   ```sql
   SELECT id FROM users WHERE = 1;
   ```
3. 等待自动语法校验完成。
4. 查看顶部语法校验状态区。

**真实粘贴路径同样复现：**

1. 复制多行 SQL 到系统剪贴板：
   ```sql
   SELECT id
   FROM users
   WHERE = 1;
   ```
2. 聚焦编辑器，执行 `Edit > Paste`。
3. 观察校验状态。

## 实际结果

- 输入与粘贴两种方式下，语法状态均显示：`语法正常`。

## 期望结果

- 应提示 `WHERE` 条件缺少左操作数/字段表达式，并标出错误行列，例如：
  `第 1 行，第 29 列：运算符 "=" 前缺少左操作数`（或与现有错误风格一致的文案）。

## 定位

- `WHERE` 校验入口：[validator.rs:605](../../crates/tools/tool-sql-formatter/src/validator.rs#L605) – [:607](../../crates/tools/tool-sql-formatter/src/validator.rs#L607)
- 条件 token 校验 `validate_condition_tokens`：[validator.rs:759](../../crates/tools/tool-sql-formatter/src/validator.rs#L759) – [:835](../../crates/tools/tool-sql-formatter/src/validator.rs#L835)
  - 已检查：条件为空、以 AND/OR 开头、尾部 AND/OR/NOT、尾部运算符缺右操作数、连续逻辑运算符。
  - 缺失检查：条件以运算符开头（缺少左操作数）；`AND` / `OR` / `(` 之后直接出现运算符。
- 对比：`WHERE a = ;` 能正确报 `运算符 "=" 后缺少右操作数`（[validator.rs:792](../../crates/tools/tool-sql-formatter/src/validator.rs#L792) – [:804](../../crates/tools/tool-sql-formatter/src/validator.rs#L804)）。

## 修复建议

- 在 `validate_condition_tokens` 中扫描顶层/括号内 token：
  - 条件起始 token 若为比较/算术运算符（`=` `<>` `!=` `<` `>` `<=` `>=` `<=>` `+` `-` `*` `/` `%` `||` 等），报 `MISSING_LEFT_OPERAND`；
  - 在 `AND` / `OR` / `LParen` 之后的第一个有效 token 若为运算符同样报错；
  - 注意保留 `BETWEEN ... AND ...`、一元正负号（如 `-1`）、函数调用等合法场景，避免误报。

## 验收标准

- [ ] `SELECT id FROM users WHERE = 1;` 报语法错误并给出行列与原因。
- [ ] `WHERE a = 1 AND = 2`、`WHERE a = 1 AND (> 2)` 等缺少左操作数的写法报错。
- [ ] `SELECT id FROM users WHERE a = ;` 继续报「缺少右操作数」。
- [ ] 合法条件（`WHERE a = -1 AND b BETWEEN 1 AND 10 AND c IS NULL` 等）不误报。
