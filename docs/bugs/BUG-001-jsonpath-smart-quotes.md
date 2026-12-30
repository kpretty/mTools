# BUG-001 JSONPath 输入框智能引号替换导致合法表达式解析失败

| 字段 | 内容 |
| --- | --- |
| 优先级 | P2（中） |
| 类型 | 功能缺陷 / macOS 输入兼容性 |
| 模块 | `json-formatter`（JSON 格式化与筛选） |
| 状态 | Fixed |
| 回归验证 | 2026-12-30 通过（见 [回归报告](../qa/regression-2026-12-30.md)） |
| 发现日期 | 2026-12-30 |
| 发现版本 | mTools v0.1.0（Tauri debug，`pnpm tauri dev`） |
| 环境 | macOS 27.3.0 arm64，WKWebView |

## 问题描述

在 JSONPath 输入框输入含方括号键的表达式时，引号会被 macOS 智能引号替换为弯引号，导致原本合法的 RFC 9535 表达式解析失败。

- `$['alpha']` → `$[‘alpha']`（U+2018）
- `$["alpha"]` → `$[“alpha"]`（U+201C）

## 复现步骤

1. 打开「JSON 格式化与筛选」，在左侧输入合法 JSON，例如 `{"alpha":1,"nums":[1,2,3]}`。
2. 在右侧 JSONPath 输入框中输入 `$['alpha']`（或 `$["alpha"]`）。
3. 观察输入框内容与结果区。

## 实际结果

- 输入框实际值变为 `$[‘alpha']`（U+2018）或 `$[“alpha"]`（U+201C）。
- 界面出现 JSONPath 语法错误提示框（输出面板下移 37px），结果回退为完整格式化 JSON。
- 间歇性出现：`$['store']['book'][0]['author']`、`$['snowflakeId']`、`$["alpha"]` 可复现；`$['nums'][0]`、`$.alpha` 不受影响。

## 期望结果

- 输入框保留 ASCII 直引号 `'` / `"`，`$['alpha']` 正常返回 `[1]`。

## 影响

- macOS 下标准写法 `$['key']` / `$["key"]`（含空格、特殊字符的 Key 必须使用该语法）极易被破坏，用户会误以为表达式写错。
- 纯粘贴（`Edit → Paste`）不会触发，问题集中在键盘输入 / 文本插入路径。

## 证据

- 输入 `$['alpha']` 后读回值：`$[‘alpha']`，码点出现 `U+2018`；输入 `$["alpha"]` 后读回值：`$[“alpha"]`，出现 `U+201C`。
- 对应输出错误提示框出现（输出面板 y=232 → 269）。
- 注：本次通过 CUA 文本输入 / AX 赋值路径复现，建议用物理键盘再复核一次。

## 定位

- 输入框为普通 `<input>`，未关闭自动更正 / 智能引号：[src/modules/json-formatter/index.tsx:509](../../src/modules/json-formatter/index.tsx#L509)（`value={jsonPath}` 在 510 行，placeholder 在 512 行）。

## 修复建议

1. 为该输入框增加 `autoCorrect="off" autoCapitalize="off" spellCheck={false}`；如 WebKit 仍替换，可在 `onChange` 中把 `‘’“”` 归一化为 `''""`（或统一使用 `autoCorrect="off"` + CSS）。
2. 顺带检查命令面板搜索框等普通输入框是否存在同类风险。
3. 补充含单/双引号与中文 Key 的测试用例：`$['a']`、`$["a"]`、`$['key with space']`、`$['中文']`。

## 验收标准

- [ ] 键盘输入 `$['alpha']` 与 `$["alpha"]` 不再出现弯引号，查询分别返回 `[1]`。
- [ ] `$['key with space']`、`$['中文']` 可正常解析。
- [ ] 粘贴含引号的 JSONPath 表达式行为保持不变。
