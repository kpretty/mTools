# BUG-017 复杂 SELECT 表达式的 AS 别名列未对齐

| 字段 | 内容 |
| --- | --- |
| 优先级 | P2（中） |
| 类型 | 功能缺陷（格式化规则） |
| 模块 | `sql-formatter`（SQL 美化） |
| 状态 | Fixed |
| 发现日期 | 2026-12-31 |
| 发现版本 | mTools v0.2.0（Tauri debug，`pnpm tauri dev`） |
| 验证方式 | GUI 自动化（macOS Accessibility 树驱动 + 系统剪贴板逐字核对） |

## 问题描述

需求（`docs/modules/sql-formatter.md` §3.2 规则 f / §5）要求：SELECT 查询列表存在 `AS` 别名时，使用制表符（Tab）对齐，使别名列纵向整齐排列。

当前实现只对长度 `<= 48` 的单行字段表达式计算对齐列；超过 48 字符的表达式、或渲染后包含换行的表达式（如标量子查询）会回退为「仅追加 1 个 Tab」，导致同一 SELECT 列表中 `AS` 列明显错位。简单字段可正常对齐，复杂 SQL 场景不满足对齐规则。

## 复现步骤

1. 打开「SQL 美化」，方言选择 `通用 SQL`（`Spark SQL` / `Hive SQL` / `Impala SQL` 同样复现），模板为「默认模板」。
2. 输入以下 SQL（4+ 字段，含窗口函数、CASE 长表达式）：
   ```sql
   select u.id as user_id, u.name as user_name, u.email as user_email, u.created_at as create_time,
          row_number() over (partition by u.region order by u.created_at desc) as rn,
          case when u.status = 1 then 'active' else 'inactive' end as user_status
   from users u;
   ```
3. 点击「格式化 / 美化」，观察 SELECT 列表各 `AS` 所在列（编辑器 `tabSize=4`，按 Tab 停靠位计算）。

## 实际结果

- 简单字段对齐到第 20 列：
  ```text
  	u.id			as user_id,
  	u.name			as user_name,
  	u.email			as user_email,
  	u.created_at	as create_time,
  ```
- 长表达式仅追加 1 个 Tab，`AS` 错位：
  ```text
  	ROW_NUMBER() OVER (PARTITION BY u.region ORDER BY u.created_at DESC)	as rn,
  	CASE WHEN u.status = 1 THEN 'active' ELSE 'inactive' END	as user_status
  ```
- 实测 `AS` 起始显示列：
  - 简单字段：第 20 列
  - `ROW_NUMBER() ...`：第 76 列
  - `CASE WHEN ... END`：第 64 列
- 含标量子查询的 SELECT 列表同样错位（多行表达式回退为单 Tab）：
  ```text
  	(
  		select MAX(o.amount)
  		from orders o
  		where o.user_id = u.id
  	)	as max_amount,
  	case when u.status = 1 then 'Y' else 'N' end	as active,
  ```

## 期望结果

- 同一 SELECT 查询列表中所有带 `AS` 别名的项，`AS` 列应在同一显示列纵向对齐；包含窗口函数、`CASE WHEN`、标量子查询等复杂表达式时也保持一致对齐。

## 定位

- Tab 对齐计算与渲染：[formatter.rs:803](../../crates/tools/tool-sql-formatter/src/formatter.rs#L803) – [:857](../../crates/tools/tool-sql-formatter/src/formatter.rs#L857)
  - 硬编码阈值 `MAX_ALIGN_EXPR_WIDTH: usize = 48`：[formatter.rs:804](../../crates/tools/tool-sql-formatter/src/formatter.rs#L804)
  - 仅对 `!expr.contains('\n')` 且宽度 `<= 48` 的项参与 `max_expr_width` 计算：[formatter.rs:805](../../crates/tools/tool-sql-formatter/src/formatter.rs#L805) – [:811](../../crates/tools/tool-sql-formatter/src/formatter.rs#L811)
  - 超过阈值或含换行时回退为单个 `"\t"`：[formatter.rs:836](../../crates/tools/tool-sql-formatter/src/formatter.rs#L836) – [:846](../../crates/tools/tool-sql-formatter/src/formatter.rs#L846)

## 修复建议

- 提高或移除 `MAX_ALIGN_EXPR_WIDTH` 限制（可保留为可配置项），让所有单行表达式参与同一目标列计算。
- 对多行渲染的表达式（如标量子查询、展开的 CASE），为其末尾行/别名行按同一目标列补齐 Tab，使 `AS` 仍与同列表其他项对齐。
- 增加单元测试：简单字段 4 项、含窗口函数、含 `CASE WHEN`、含标量子查询的 SELECT 列表均断言 `AS` 显示列一致。

## 验收标准

- [ ] 上述复杂 SQL 格式化后，6 个查询项的 `AS` 位于同一显示列。
- [ ] 标量子查询场景中 `as max_amount` 与 `as active` 的 `AS` 位于同一显示列。
- [ ] 简单字段列表（文档示例 2）对齐效果不退化。
- [ ] 文档 §3.2 示例输出与既有格式化单测保持通过。
