# BUG-015 SQL 语法校验漏报重复 SELECT 关键字

| 字段 | 内容 |
| --- | --- |
| 优先级 | P2（中） |
| 类型 | 功能缺陷（语法校验漏报） |
| 模块 | `sql-formatter`（SQL 美化） |
| 状态 | Fixed |
| 发现日期 | 2026-12-31 |
| 发现版本 | mTools v0.2.0（Tauri debug，`pnpm tauri dev`） |
| 验证方式 | GUI 自动化（macOS Accessibility 树驱动 + 系统剪贴板核对） |

## 问题描述

在 `SELECT` 查询列表位置再次出现 `SELECT` 关键字时，快速语法校验没有报错，仍显示「语法正常」。第二个 `SELECT` 被当作普通查询字段表达式处理，导致明显非法的 SQL 通过校验。

## 复现步骤

1. 打开「SQL 美化」，清空编辑器。
2. 输入或粘贴以下 SQL：
   ```sql
   SELECT SELECT id FROM users;
   ```
3. 等待自动语法校验完成（或点击「格式化 / 美化」）。
4. 查看顶部语法校验状态区。

## 实际结果

- 语法状态显示：`语法正常`。
- 没有错误行标记或错误原因提示。

## 期望结果

- 应判定为语法错误，并在状态区展示错误所在行、列与简要原因（例如：`SELECT` 后出现非法关键字 `SELECT`，缺少有效查询字段表达式）。

## 定位

- `SELECT` 子句校验入口：[validator.rs:552](../../crates/tools/tool-sql-formatter/src/validator.rs#L552) – [:571](../../crates/tools/tool-sql-formatter/src/validator.rs#L571)
- 字段列表校验函数 `validate_comma_list`：[validator.rs:682](../../crates/tools/tool-sql-formatter/src/validator.rs#L682)
- 当前仅检查查询列表为空、逗号位置与 `AS` 别名，未检测未加引号的保留关键字（如重复 `SELECT`）作为字段表达式。

## 修复建议

- 在 `SELECT` 查询列表校验中扫描顶层 token：若查询项以保留关键字 `SELECT`（或 `FROM` / `WHERE` / `GROUP` / `ORDER` / `HAVING` / `LIMIT` 等不合法表达式起始词）开头，报 `INVALID_SELECT_ITEM` 错误并给出 token 行列号。
- 注意跳过引号包裹的标识符与字符串字面量，避免将合法的 `select` 列名（被反引号/双引号包裹时）误报。

## 验收标准

- [ ] `SELECT SELECT id FROM users;` 报语法错误，并显示错误行号、列号与原因。
- [ ] `SELECT id SELECT name FROM users;` 等字段中出现重复关键字的写法同样报错。
- [ ] 合法的 `SELECT \`select\` FROM t;` / `SELECT "select" FROM t;` 不误报。
- [ ] 复测现有正确用例（`SELECT id, name FROM users;` 等）仍显示「语法正常」。
