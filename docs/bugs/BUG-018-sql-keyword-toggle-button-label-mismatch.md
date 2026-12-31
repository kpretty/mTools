# BUG-018 关键词大小写切换按钮文案与实际转换方向不一致

| 字段 | 内容 |
| --- | --- |
| 优先级 | P3（一般） |
| 类型 | 体验问题 |
| 模块 | `sql-formatter`（SQL 美化） |
| 状态 | Fixed |
| 发现日期 | 2026-12-31 |
| 发现版本 | mTools v0.2.0（Tauri debug，`pnpm tauri dev`） |
| 验证方式 | GUI 自动化（macOS Accessibility 树驱动 + 系统剪贴板核对） |

## 问题描述

工具栏关键词大小写切换按钮的文案由持久化偏好 `prefs.keywordCase`（上次切换后记录的大小写）决定；而实际点击时后端 `toggle` 动作是根据**当前编辑器内 SQL 文本的关键词大小写分布**决定转大写还是转小写。当偏好状态与当前粘贴的 SQL 大小写不一致时，按钮文案与实际转换方向相反，Toast 提示与按钮文字冲突。

## 复现步骤

1. 以默认偏好打开「SQL 美化」（`keywordCase` 默认 `upper`，按钮初始文案为「关键词转小写」）。
2. 在编辑器中输入或粘贴全小写关键词的 SQL：
   ```sql
   select id from users;
   ```
3. 观察工具栏按钮文案，然后点击该按钮。
4. 查看 Toast 提示与编辑器结果。

## 实际结果

- 点击前按钮文案：`关键词转小写`。
- 点击后 Toast：`已将 2 个 SQL 关键词切换为大写`。
- 编辑器内容变为：
  ```sql
  SELECT id FROM users;
  ```
- 按钮文案仍为：`关键词转小写`（与实际动作“转大写”不一致）。
- 再次点击后才切换为小写，同时按钮文案变为 `关键词转大写`。

## 期望结果

- 按钮文案与实际转换方向一致：若提示/执行“转大写”，按钮应显示「关键词转大写」；或直接使用不区分方向的固定文案「切换关键词大小写」，避免误导。

## 定位

- 按钮文案渲染：[index.tsx:604](../../src/modules/sql-formatter/index.tsx#L604) – [:611](../../src/modules/sql-formatter/index.tsx#L611)（`prefs.keywordCase === "lower" ? "转大写" : "转小写"`）
- 切换处理仅发送 `action: "toggle"`，随后用返回的 `appliedCase` 更新偏好：[index.tsx:370](../../src/modules/sql-formatter/index.tsx#L370) – [:395](../../src/modules/sql-formatter/index.tsx#L395)
- 后端 `Toggle` 实际方向由当前 SQL 关键词大小写统计决定：[case_convert.rs:84](../../crates/tools/tool-sql-formatter/src/case_convert.rs#L84) – [:105](../../crates/tools/tool-sql-formatter/src/case_convert.rs#L105)
- 默认偏好 `keywordCase: "upper"`：[index.tsx:59](../../src/modules/sql-formatter/index.tsx#L59) – [:64](../../src/modules/sql-formatter/index.tsx#L64)

## 修复建议

- 方案 A（推荐）：按钮固定文案改为「切换关键词大小写」，去除方向暗示，Toast 继续报告实际转换结果。
- 方案 B：前端按当前 SQL 关键词大小写分布计算“下一次点击将转大写/小写”并渲染文案；或改为显式 `upper` / `lower` 动作，使按钮文案与动作语义严格一致。

## 验收标准

- [ ] 默认偏好下粘贴全小写 SQL，按钮文案与实际转换结果不再矛盾。
- [ ] 大写 SQL / 小写 SQL 切换后，Toast 文案与编辑器结果一致。
- [ ] 连续点击在关键词大写 ↔ 小写之间正常切换，标识符/字符串保持原样。
