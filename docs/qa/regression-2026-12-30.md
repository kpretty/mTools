# mTools v0.1.0 Bug 修复回归报告

| 项 | 内容 |
| --- | --- |
| 回归日期 | 2026-12-30 |
| 被测对象 | mTools（`mtools-app`）修复后源码（19:29–19:32 变更，Tauri debug 重新构建，Vite dev 热更新） |
| 回归范围 | [docs/bugs/](../bugs/README.md) 全部 14 张 Bug 单（BUG-001 ~ BUG-014）逐项回归 + 核心功能冒烟 + 后端单测 + 类型检查 |
| 回归结论 | **14 / 14 通过（Fixed）**，未发现由本次修复引入的新功能回归；UX 评审项（docs/ux/）不在本次修复范围，仍未处理 |
| 自动化校验 | `cargo test --workspace` 全部通过（17 个单测：tool-json-format 9、tool-json-diff 7、registry 1）；`tsc --noEmit` 0 错误 |

> 环境限制：仍无法截取该透明窗口画面，也无法向 `mtools-app` 注入键盘事件（应用 `bundle_id` 为空，CUA 键盘解析失败）。因此 BUG-013（F7 快捷键）与 BUG-014 的 Esc 路径以**源码审查**确认，其余均通过 UI 交互 / 无障碍树 / 剪贴板实测验证。

---

## 1. Bug 单逐项回归结果

| 编号 | 优先级 | 标题 | 结果 | 验证方式 |
| --- | --- | --- | --- | --- |
| [BUG-001](../bugs/BUG-001-jsonpath-smart-quotes.md) | P2 | JSONPath 输入框智能引号替换导致合法表达式解析失败 | ✅ 通过 | UI 实测（含空格/中文/转义引号 Key） |
| [BUG-002](../bugs/BUG-002-home-card-nested-button-a11y.md) | P2 | 首页模块卡片无障碍激活命中收藏星标 | ✅ 通过 | UI 无障碍树 + AX 激活 |
| [BUG-003](../bugs/BUG-003-tab-nested-close-button-a11y.md) | P2 | 顶部标签页无障碍激活命中关闭按钮 | ✅ 通过 | UI 无障碍树 + AX 激活 |
| [BUG-004](../bugs/BUG-004-diff-autocompare-toggle-ineffective.md) | P2 | 「粘贴后自动触发对比」开关无效 | ✅ 通过 | UI 实测（开/关/立即对比/过期提示） |
| [BUG-005](../bugs/BUG-005-indent-switch-while-minified.md) | P3 | 压缩模式下切换缩进无即时效果 | ✅ 通过 | UI 实测 |
| [BUG-006](../bugs/BUG-006-beyond-64bit-number-precision.md) | P3 | 超出 64 位范围的高精度数字静默丢精度 | ✅ 通过 | UI 实测（格式化/JSONPath/Diff）+ 单测 |
| [BUG-007](../bugs/BUG-007-diff-single-side-error-banner.md) | P3 | 仅填写一侧 JSON 时立即报红错误 | ✅ 通过 | UI 实测 |
| [BUG-008](../bugs/BUG-008-diff-stats-not-in-a11y-tree.md) | P3 | 对比结果统计与状态文本未暴露到无障碍树 | ✅ 通过 | UI 无障碍树读取 role=status |
| [BUG-009](../bugs/BUG-009-toggle-buttons-missing-aria-state.md) | P3 | 状态类按钮缺少 aria-pressed / aria-checked | ✅ 通过 | UI 无障碍树状态读取 |
| [BUG-010](../bugs/BUG-010-jsonpath-input-missing-label.md) | P3 | JSONPath 输入框缺少可访问名称 | ✅ 通过 | UI 无障碍树 |
| [BUG-011](../bugs/BUG-011-error-banner-missing-aria-live.md) | P3 | 错误提示缺少 role="alert" / aria-live | ✅ 通过 | UI 无障碍树读取错误全文 |
| [BUG-012](../bugs/BUG-012-copy-result-shortcut-missing-in-diff.md) | P3 | ⌘⇧C 复制结果快捷键在对比模块未实现 | ✅ 通过 | UI 按钮 + 剪贴板实测；快捷键监听源码确认 |
| [BUG-013](../bugs/BUG-013-diff-f7-listener-not-scoped.md) | P3 | F7 / ⇧F7 监听未限定激活模块 | ✅ 通过 | 源码审查（键盘注入受限，需实机复核） |
| [BUG-014](../bugs/BUG-014-jsonpath-cheatsheet-outside-close.md) | P3 | JSONPath 语法速查浮层不支持点击空白 / Esc 关闭 | ✅ 通过 | UI 实测外部点击/X 关闭；Esc 源码确认 |

---

## 2. 回归证据详情

### BUG-001 JSONPath 智能引号（已修复）
- 输入 `$['store']['book'][0]['author']`：输入框值保持 ASCII 直引号（码点 `0x27`，无 U+2018），输出 `["Martin Kleppmann"]`。
- 输入 `$["store"]["book"][1]["author"]`：保持 `0x22` 直双引号，输出 `["Steve Klabnik"]`。
- 扩展验证：对 `{"key with space":1,"中文":2,"a'b":3}` 分别查询 `$['key with space']`→`[1]`、`$['中文']`→`[2]`、`$['a\'b']`→`[3]`、`$["key with space"]`→`[1]`，全部正确。
- 修复方式确认：输入框增加 `autoCorrect="off" autoCapitalize="off" autoComplete="off" spellCheck={false}`，并在 `onChange` 中 `normalizeSmartQuotes`（[json-formatter/index.tsx:51](../../src/modules/json-formatter/index.tsx#L51)、[:558](../../src/modules/json-formatter/index.tsx#L558)）。

### BUG-002 首页卡片无障碍激活（已修复）
- 无障碍树中每张卡片现为独立两个控件：`AXButton "打开 JSON 格式化与筛选：…"` 与 `AXCheckBox "收藏置顶 JSON 格式化与筛选" (value=0)`，无嵌套按钮。
- AX 激活「打开 JSON 智能对比」后：标签栏出现/选中 `JSON 智能对比=true`，页面进入对比工具，收藏计数保持 `0`。
- AX 激活星标：`收藏置顶 → 取消收藏`，value `0 → 1`，仍停留首页；再次点击恢复 `0`。

### BUG-003 标签页无障碍激活（已修复）
- 无障碍树为 `AXTabGroup "已打开的工具标签"`，内含 `AXRadioButton "JSON 格式化与筛选" (true/false)` 与 `AXButton "关闭 JSON 格式化与筛选"` 同级控件。
- AX 激活 `JSON 格式化与筛选` 标签：`value` 由 false→true，两个标签均保留，格式化输入内容仍为之前的 `{"a":1,"msg":"hello"}`。
- AX 激活 `关闭 JSON 格式化与筛选`：仅关闭该标签并自动激活 `JSON 智能对比`。

### BUG-004 自动对比开关（已修复）
- 「选项」内复选框已更名「输入 / 粘贴自动对比」，`value 1 → 0` 后：
  - 两侧填入 `{"a":1}` / `{"a":2}` 不再自动对比（计数 `0/0`，显示引导「已关闭自动对比，请点击工具栏「立即对比」或按 ⌘Enter 执行对比」）。
  - 点击「立即对比」后正常出结果（`1/1`，状态「新增 0 行，删除 0 行，修改 1 行」）。
  - 修改右侧为 `{"a":3}` 后不自动刷新，出现「输入已变更，点击「立即对比」刷新」提示；再次点击「立即对比」后更新为 `a=3` 的对比结果。
  - 重新勾选开关（`0 → 1`）后再修改输入，自动对比恢复。
- 修复方式确认：响应式 effect 受 `prefs.autoCompareOnPaste` 控制，并新增「立即对比」按钮、stale 提示、⌘Enter 手动对比（[json-diff/index.tsx:211](../../src/modules/json-diff/index.tsx#L211)、[:495](../../src/modules/json-diff/index.tsx#L495)）。

### BUG-005 压缩模式切换缩进（已修复）
- 示例 JSON → 点击「压缩」输出 590 字节单行；点击「4 空格」后输出立即重排为 4 空格美化格式；此时状态 `格式化=1`、`压缩=0`、`4 空格=1`。

### BUG-006 超出 64 位数字精度（已修复）
- 工作区 `serde_json` 启用 `preserve_order, arbitrary_precision`（[Cargo.toml:18](../../Cargo.toml#L18)）。
- 输入 `{"big":123456789012345678901234567890,"fp":0.1234567890123456789,"maxU64":18446744073709551615,"minI64":-9223372036854775808}`，输出逐字保留：`123456789012345678901234567890`、`0.1234567890123456789`、u64/i64 边界值。
- JSONPath `$..big` → `[123456789012345678901234567890]`，精度无损。
- 对比模块：`{"id":...890,"amount":1.234567890123456789012345}` vs `{"id":...891,"amount":...}` → 行内两侧长数字均逐字精确显示。
- 新单测 `preserves_beyond_64bit_numbers_and_high_precision_decimals`、`queries_jsonpath_with_bracket_quotes_spaces_and_unicode_keys` 通过。

### BUG-007 单侧填写引导（已修复）
- 仅填左侧 `{"a":1}`：无红色错误条、无「降级为纯文本 Git Diff」按钮，结果区显示「已输入左侧 JSON，请粘贴右侧 JSON 以开始对比」。
- 仅填右侧：显示「已输入右侧 JSON，请粘贴左侧 JSON 以开始对比」。
- 两侧均填且左侧非法 `{bad`：仍正常显示「左侧 JSON 语法错误（第 1 行，第 2 列）：key must be a string at line 1 column 2」与降级按钮。

### BUG-008 统计/状态无障碍播报（已修复）
- 无障碍树中 `role=status` 的 `output` 通过 `aria-label` 暴露完整状态文本：
  - 不严格 Key 乱序：`对比结果：两个 JSON 语义完全一致（已忽略 Key 顺序或空白格式差异）`
  - 完全相同：`对比结果：完全一致`
  - 有差异：`对比结果：新增 0 行，删除 0 行，修改 1 行`
  - 降级模式：`纯文本 Git Diff 降级模式，对比结果：新增 0 行，删除 0 行，修改 1 行`
- 「对比结果」标题改为语义化 `<h2>`。修复见 [json-diff/index.tsx:774](../../src/modules/json-diff/index.tsx#L774) – [:865](../../src/modules/json-diff/index.tsx#L865)。

### BUG-009 aria 状态语义（已修复）
- 实测无障碍树字段：
  - 主题：`跟随系统外观=1 / 浅色=0 / 深色=0`（`radiogroup` + `radio`）。
  - 首页筛选：`全部 (2)=1 / 常用收藏 (0)=0 / JSON 工具 (2)=0`（`AXCheckBox`，aria-pressed）。
  - 格式化：`格式化=1 / 压缩=0`、缩进 `2 空格=1 / 4 空格=0`、`按 Key 排序 0↔1`、`粘贴自动格式化=1`、`单条解包 0↔1`。
  - 对比：模式 `不严格=1 / 严格=0`、视图 `并排=1 / 行内=0`、`仅看差异 1↔0`（点击切换为「展开全部」）、选项复选框 0/1 均正确暴露。

### BUG-010 JSONPath 输入框可访问名称（已修复）
- 无障碍树：`AXTextField title="JSONPath 筛选表达式"`；有内容时出现 `AXButton "清空 JSONPath"`。见 [json-formatter/index.tsx:558](../../src/modules/json-formatter/index.tsx#L558) – [:580](../../src/modules/json-formatter/index.tsx#L580)。

### BUG-011 错误提示可播报（已修复）
- 格式化非法 JSON：无障碍树直接可读完整错误文本 `JSON 语法错误（第 3 行，第 7 列）：expected value at line 3 column 7`，且输入内容保留。
- 非法 JSONPath `$[`：可读 `JSONPath 语法错误：at position 1, parser error`。
- 对比非法：可读 `左侧 JSON 语法错误（第 1 行，第 2 列）：key must be a string at line 1 column 2`。
- 源码确认错误容器均带 `role="alert" aria-live="assertive"`（[json-formatter/index.tsx:484](../../src/modules/json-formatter/index.tsx#L484)、[:654](../../src/modules/json-formatter/index.tsx#L654)；[json-diff/index.tsx:662](../../src/modules/json-diff/index.tsx#L662)）。

### BUG-012 对比模块复制结果（已修复）
- 对比 `{"a":1}` vs `{"a":2}` 点击结果区「复制结果」后，剪贴板内容为：
  ```
    {
  -   "a": 1
  +   "a": 2
    }
  ```
- 无结果时「复制结果」为 disabled；结果区新增按钮与「已复制」反馈（[json-diff/index.tsx:279](../../src/modules/json-diff/index.tsx#L279)、[:870](../../src/modules/json-diff/index.tsx#L870)）。
- `mtools:copy-result` 监听已添加（[:291](../../src/modules/json-diff/index.tsx#L291)）；⌘⇧C 键盘注入受环境限制未实按。

### BUG-013 F7 作用域（源码确认）
- `useIsToolActive()` 从 `ToolActiveContext` 读取激活状态；F7 监听 effect 首行 `if (!isActive) return;`（[json-diff/index.tsx:253](../../src/modules/json-diff/index.tsx#L253) – [:277](../../src/modules/json-diff/index.tsx#L277)）。
- Shell 为每个标签页包裹 `ToolActiveContext.Provider value={isActive}`（[ShellLayout.tsx:361](../../src/shell/ShellLayout.tsx#L361)）。
- 键盘无法注入，建议人工按一次 F7 复核。

### BUG-014 速查浮层关闭（已修复）
- 打开速查浮层后无障碍树出现 `AXGroup "常用 JSONPath 语法速查"` 与示例按钮；点击浮层外部（输出编辑器）后 dialog 与示例按钮全部消失。
- 点击 `X`（aria-label「关闭速查浮层」）可关闭；`?` 触发器 `aria-expanded` 切换。
- Esc 关闭由通用 `useDismissiblePopover` 实现（[useDismissiblePopover.ts](../../src/components/useDismissiblePopover.ts)），源码确认；对比页「选项」浮层复用同一逻辑，实测点击外部同样关闭。

---

## 3. 核心功能冒烟回归（除 Bug 单外）

| 模块 | 回归项 | 结果 |
| --- | --- | --- |
| JSON 格式化 | 示例载入、2/4 空格与 Tab、压缩、按 Key 排序、反转义、64 位整数、非法 JSON 保留输入、清空、复制结果 | ✅ 通过 |
| 粘贴自动格式化 | 系统 `Edit → Paste` 真实粘贴：输入被改写为美化 JSON，`18446744073709551615` 精确保留 | ✅ 通过 |
| JSONPath | `$.store.book[*].author`、`$..price`、`$.items[?(@.count > 1)]`、`$.store.book[?(@.price < 10 && @.active == true)].title`（`匹配 1 项`）、单条解包、清空 JSONPath | ✅ 通过 |
| JSON 对比 | 示例（3 处差异 `1/3→2/3→3/3→1/3`、上一处回绕）、并排/行内、折叠「展开未变更的 3 行」、仅看差异开关、左右互换、各自格式化、纯文本降级、清空 | ✅ 通过 |
| 对比语义判定 | 不严格 Key 乱序 `0/0`、严格 Key 乱序 `1/1`、严格空白差异默认 `0/0` 且逐字比对 `1/1`、忽略数组顺序 `[1,2]` vs `[2,1]` `0/0`、恢复开关 `1/1` | ✅ 通过 |
| 壳层 | 首页打开卡片、标签切换/关闭、收藏星标、搜索面板、主题切换、State 保持 | ✅ 通过（搜索仅通过按钮路径验证） |
| 后端/类型 | `cargo test --workspace` 17 passed / 0 failed；`tsc --noEmit` 0 错误 | ✅ 通过 |

---

## 4. 非阻断观察与遗留项

1. **UX 评审项不在本次 Bug 修复范围**：`docs/ux/ux-review-2026-12-30.md` 的 13 条产品体验问题本轮未处理。回归中可复现的典型项：
   - **UX-001**：默认收藏仍为全部工具（[ShellLayout.tsx:88](../../src/shell/ShellLayout.tsx#L88)）；收藏一个工具后「全部」视图仍重复展示 2 张同工具卡片（实测 `常用收藏` 与 `JSON 工具` 各渲染一次）。仅影响体验，不影响功能，建议后续排期。
   - **UX-002/003/004/012/013**：工具栏混排、单分类筛选 pills、双搜索入口、示例/清空无确认、首页 1180 居中 vs 工具页全宽等均保持原状。
2. **智能引号归一化范围的极小副作用**：`normalizeSmartQuotes` 会对 JSONPath 输入的所有弯引号做 ASCII 归一化，若用户 JSON 的 Key/值本身包含中文弯引号（`‘’“”`），将无法通过该输入框精确匹配。属极低概率场景，可考虑仅在检测到“原本为直引号被系统替换”的上下文时归一化，或保持现状并在文档说明。
3. **键盘类路径待人工复核**：BUG-013（F7 / Shift+F7）与 BUG-014 的 Esc 关闭、以及 BUG-012 的 ⌘⇧C 快捷键无法在本环境注入按键，需人工在实机按一次确认；相关逻辑与按钮等效路径均已验证通过。
4. **观察（非缺陷）**：关闭自动对比后，如果用户整段替换某一侧输入（替换过程中该侧瞬时为空），旧对比结果会被清空并同时显示引导与「输入已变更」提示；点击「立即对比」即恢复。正常键入不会触发，仅作知悉。

---

## 5. 回归后环境状态

- 已关闭本轮打开的所有工具标签页并回到首页。
- 持久化偏好保持默认/测试前状态：`theme="auto"`、`favorites=[]`、`json-formatter.autoFormatOnPaste=true`、`json-diff` 全部默认值（`non_strict / split / space2 / autoCompareOnPaste=true / strictPreserveWhitespace=false / ignoreArrayOrder=false / foldUnchanged=true`）。
- 系统剪贴板保留为本次回归用 JSON `{"alpha":1,"nums":[1,2,3],"id":18446744073709551615}`。
