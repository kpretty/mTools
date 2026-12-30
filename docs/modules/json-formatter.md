# JSON 字符串格式化与 JSONPath 筛选（`json-formatter`）

| 元数据 | 内容 |
| :--- | :--- |
| **`tool-id`** | `json-formatter` |
| **所属分类** | `json`（JSON 工具） |
| **目标版本** | `v0.1`（基础版已上线）/ `v0.2`（JSONPath 回车生效与智能补全优化） |
| **当前状态** | `测试中` |
| **后端 Crate** | `crates/tools/tool-json-format` |
| **前端目录** | `src/modules/json-formatter/` |
| **导航卡片简介** | 粘贴自动美化 JSON，支持语法校验与 JSONPath 智能补全筛选 |
| **搜索关键词** | `["json", "format", "pretty", "minify", "jsonpath", "格式化", "筛选", "补全"]` |

---

## 1. 背景与目标场景

开发者在排查接口响应、日志或配置文件时，经常需要快速将压缩或转义后的 JSON 字符串美化阅读，并从中提取特定字段（如列表中的所有 ID 或满足条件的节点）。本模块提供纯本地、无损精度的 JSON 自动格式化与 JSONPath 筛选能力。

### 1.1 v0.2 优化需求背景

在 v0.1 中，JSONPath 输入框采用 `150ms` 防抖实时执行，存在两类高频体验痛点：
1. **输入中途频繁报错与视图闪烁**：用户尚未输完表达式（如刚输入 `$.store.book[`）就触发求值，导致频繁出现语法错误提示或结果视图跳动。
2. **记忆字段名成本高**：面对嵌套较深或字段较多的 JSON，用户需要反复对照原文手动拼写 Key 名称。

因此 v0.2 重点优化以下两项能力：
- **回车后才生效**：输入过程中仅维护草稿与提供补全，按下 `Enter`（或点击执行按钮）后才正式执行筛选。
- **基于实际 JSON 数据的关键词提示与补全**：用户输入 JSONPath 过程中，基于当前编辑区真实 JSON 结构实时给出字段名、数组操作与过滤条件补全建议。

---

## 2. 界面布局与核心交互流程

### 2.1 自动格式化流程

1. **粘贴即格式化**：用户向编辑区粘贴任意 JSON 字符串后，系统自动触发校验与美化格式化，无需手动点击按钮。
2. **工具栏控件**：
   - `粘贴自动格式化` 开关（默认**开启**；关闭后允许手动编辑残缺 JSON 后再触发）
   - 缩进选择：`2 空格`（默认）、`4 空格`、`Tab`，切换后立即重排输出
   - 快捷操作：`格式化`、`压缩 (Minify)`、`反转义 (Unescape)`、`按 Key 排序`（默认关闭）、`展开全部 / 折叠全部`、`一键复制`、`清空`
3. **代码编辑与阅读区（L3 材质）**：支持语法高亮（Key、String、Number、Boolean、Null 区分配色）、行号、按对象/数组层级折叠。

### 2.2 JSONPath 筛选交互

1. **独立筛选栏**：位于输出区上方，占位提示如 `输入 JSONPath 筛选并按 Enter 生效，例如 $.store.book[*].author`。
2. **回车生效机制（v0.2 优化）**：
   - **草稿与生效态分离**：用户输入过程中仅更新输入框草稿，**不自动触发** JSONPath 筛选计算，也不弹出中途语法错误，保持主编辑区或上次已生效筛选视图稳定。
   - **显式触发执行**：用户在筛选框按下 `Enter`（在未选中补全候选或补全浮层关闭时）或点击右侧 `执行` 按钮后，才触发 `json_query_path` 计算并展示筛选结果与命中条数徽章（如 `匹配 5 项` / `无匹配结果`）。
   - **未应用状态提示**：当输入框内容与当前已生效的表达式不一致时，展示轻量提示（如 `按 Enter 执行`），清晰告知当前变更尚未生效；若将输入框清空后按 `Enter`，或点击清空 `×` / `返回编辑` 按钮，则退出筛选视图回到完整文档编辑。
3. **基于实际 JSON 数据的关键词提示与补全（v0.2 新增）**：
   - **仅输入时触发**：点击或聚焦筛选输入框时**不主动弹出**补全浮层；仅在用户实际输入/编辑非空字符时（或显式按下 `↓` 唤起时）才基于当前合法 JSON 数据弹出候选列表，清空输入时自动收起浮层。
   - **候选项信息**：每条建议展示补全关键词、值类型徽章（如 `object`、`array[3]`、`string`、`number`、`bool`、`operator`）及简洁值预览/说明，并高亮匹配字符。
   - **键盘与鼠标交互**：
     - `↑` / `↓`：在候选列表中上下切换高亮项（自动滚动至可视区）。
     - `Tab`：接受当前高亮项（若当前无高亮项则接受首项），将文本补全至光标对应区间，并保持输入框聚焦以便继续输入下一层级。
     - `Enter`：若补全浮层打开且存在**已高亮选中项**，则优先执行补全；若无高亮项或补全浮层关闭，则直接执行当前 JSONPath 筛选。
     - 鼠标点击：点击任意候选项直接完成补全并回焦输入框。
     - `Esc`：仅关闭补全浮层，不清空输入框内容（随后按 `Enter` 可直接执行）。
     - **中文输入法（IME）兼容**：处于输入法组合态（`isComposing`）时，`Enter` 仅用于确认输入法候选词，不误触补全或执行筛选。
4. **辅助能力**：
   - `单条直出`（单条匹配自动解包）开关：默认关闭；开启后当仅命中 1 项时直接输出该值而非单元素数组 `[value]`；若当前已有生效筛选，切换该开关或缩进设置时自动对**已生效表达式**重新排版。
   - 右侧 `?` 按钮弹出毛玻璃语法速查卡片（Cheatsheet），点击常用示例可一键填入并立即执行筛选（若文档为空则自动载入示例 JSON）。
   - 支持一键复制当前筛选后的 JSON 结果。

---

## 3. 核心业务规则与边界条件

- **JSONPath 标准**：后端采用 `serde_json_path`（遵循 RFC 9535），必须支持根节点 `$`、点号/括号访问 `.key` / `['key']`、递归下降 `..key`、通配符 `*` / `[*]`、数组索引与切片 `[0]` / `[-1]` / `[0:3]`、联合 `[0,2]` 及条件过滤 `[?(@.price < 10 && @.active == true)]`。
- **JSONPath 智能补全上下文规则（v0.2）**：
  - **严格后端解析**：遵循平台 NFR，严禁在前端使用 JS `JSON.parse` 解析原始 JSON；所有文档解析与补全候选推导均在 Rust 侧完成。
  - **点号与根路径补全**：输入 `""`、`$`、`$.`、`$.foo.`、`$.foo.ba` 或 `$.arr[*].` 时，基于光标前合法前缀路径求值得到的实际节点集合，提取并去重所有可用对象 Key，按“前缀匹配优先、子串匹配其次、保留文档原始顺序”排序。
  - **特殊字符 Key 自动括号转义**：若字段名包含空格、连字符、引号或以数字开头等不满足 RFC 9535 点号简写规范的字符（如 `key with space`、`first-name`），补全时自动替换为合法括号写法 `['key with space']`。
  - **数组节点智能衔接**：当前路径命中数组节点时（如 `$.store.book` 或 `$.store.book[`），提示 `[*]`（并标注数组长度）、`[0]`、`[-1]`、`[0:2]`、`[?(@.` 等常用操作符；若用户直接输入了 `$.store.book.`，兼容提示 `[*].<子字段>` 便于快速展开数组元素字段。
  - **括号属性补全**：输入 `$['` / `$["` / `$.store['bo` 时，按用户使用的引号风格补全字段名及闭合 `']` / `"]`。
  - **递归下降补全**：输入 `$..` 或 `$.store..pr` 时，递归遍历当前前缀节点下的全部后代对象（带节点访问上限保护），汇总去重后的候选字段名。
  - **过滤条件内补全**：输入 `$.store.book[?(@.` 或 `$.store.book[?(@.price < 10 && @.` 时，解析过滤目标数组元素结构并提示元素可用字段；输入比较运算符（如 `== `）后，结合字段类型/样本值给出候选值或常用操作符提示。
  - **智能默认高亮（`autoHighlight`）**：当光标处于**未完成片段**（如 `$.`、`$.st`、`$.store.`、`$..`、`$.book[`、`[?(@.`）时默认高亮首项，方便直接按 `Enter` / `Tab` 补全；当光标处于**已完整路径**（如 `$.store`、`$.store.book`）且候选为可选的下一级延伸时，默认不高亮（`autoHighlight: false`），确保用户直接按 `Enter` 可立即执行查询，按 `↓` 或 `Tab` 则可继续下钻补全。
- **反转义规则**：当开启或点击 `反转义` 时，能够识别外层带引号且内部转义的 JSON 字符串（例如 `"{\"a\":1,\"b\":\"hi\"}"`），先解包还原再格式化为合法 JSON。
- **64 位整数无损**：严禁经由前端 JS `JSON.parse` 处理原始文本，所有解析、排序、压缩、补全推导与 JSONPath 查询全部在 Rust 侧完成。
- **按 Key 排序**：开启时递归对所有对象节点的 Key 按字典序排列，数组元素顺序保持不变。

---

## 4. 前后端 IPC 接口契约（Tauri Commands）

```ts
// 1. JSON 格式化 / 压缩 / 校验
// Command: json_format
interface JsonFormatRequest {
  input: string;
  mode: 'pretty' | 'minify';
  indent: 'space2' | 'space4' | 'tab';
  sortKeys: boolean;
  unescape: boolean;
}

interface JsonFormatResponse {
  ok: boolean;
  output?: string;
  error?: {
    message: string;
    line?: number;
    column?: number;
  };
  stats?: {
    bytes: number;
    lines: number;
  };
}

// 2. JSONPath 筛选
// Command: json_query_path
interface JsonPathQueryRequest {
  input: string;          // 原始或格式化后的合法 JSON
  expression: string;     // JSONPath 表达式
  indent: 'space2' | 'space4' | 'tab';
  unwrapSingle: boolean;  // 仅命中 1 项时是否解包
}

interface JsonPathQueryResponse {
  ok: boolean;
  matchCount: number;
  output?: string;
  error?: {
    type: 'INVALID_JSON' | 'INVALID_JSONPATH';
    message: string;
  };
}

// 3. JSONPath 智能补全（v0.2 新增）
// Command: json_suggest_path
interface JsonPathSuggestRequest {
  input: string;          // 当前编辑区的原始 JSON 字符串
  expression: string;     // 当前 JSONPath 输入框草稿
  cursor?: number;        // 光标位置（UTF-16 码元索引，缺省为表达式末尾）
}

type JsonPathSuggestionKind = 'key' | 'recursiveKey' | 'operator' | 'value';

interface JsonPathSuggestItem {
  label: string;                // 候选列表展示文案
  insertText: string;           // 替换 [replaceStart, replaceEnd) 的实际文本
  kind: JsonPathSuggestionKind; // 候选项类别
  valueType?: string;           // 关联值类型（object / array / string / number / boolean / null / mixed）
  detail?: string;              // 附加说明或样本值预览
  replaceStart: number;         // 替换起始位置（UTF-16 码元索引）
  replaceEnd: number;           // 替换结束位置（UTF-16 码元索引）
}

interface JsonPathSuggestResponse {
  ok: boolean;
  autoHighlight: boolean;       // 是否默认高亮首项（未完成片段为 true，完整路径延伸为 false）
  items: JsonPathSuggestItem[];
}
```

---

## 5. 异常与降级策略

- **非法 JSON 输入**：**严禁清空用户输入**；顶部/底部展示柔和红色毛玻璃错误提示条，注明具体错误原因及行号/列号，并在编辑器对应行标红高亮；此时 JSONPath 补全静默返回空列表，不弹出额外报错。
- **非法 JSONPath 表达式**：仅在用户按 `Enter`（或点击执行）后才校验并提示语法错误，且不影响主编辑区中的原始 JSON 内容；若此前已有有效筛选结果，保留上次有效结果供对照。
- **大文本保护**：单次输入超过 2MB 时自动关闭实时逐键重算，并对 JSONPath 补全启用遍历节点上限（如递归最多遍历 4,000 个节点、最多返回 50 条候选）与防抖降级，保障界面流畅不卡顿。

---

## 6. QA 验收清单

- [ ] 粘贴压缩的单行 JSON 字符串后自动完成美化并正确语法高亮。
- [ ] 粘贴含 19 位长整型 ID（如 `{"id": 1234567890123456789}`）的 JSON，格式化与 JSONPath 提取后数值精确无损。
- [ ] 粘贴被转义的 JSON 字符串（如 `"{\"a\":1}"`），点击反转义后正确还原并美化。
- [ ] **回车生效验证**：在 JSONPath 输入框键入 `$.store.book[` 或完整表达式但不按回车时，结果区不切换且不弹出语法错误；按下 `Enter`（或点击 `执行` 按钮）后立即展示准确筛选结果与匹配条数。
- [ ] **修改未生效提示**：已有筛选结果后修改表达式但未按回车，界面展示未应用提示且保留上次结果；按下 `Enter` 后刷新为新结果；清空输入框后按 `Enter` 或点击 `返回编辑` 恢复完整文档。
- [ ] **基于真实 JSON 的关键词补全**：输入 `$.`、`$.st`、`$.store.book[`、`$.store.book[*].`、`$..`、`$.store.book[?(@.` 时均能基于当前 JSON 真实字段给出准确候选与类型提示；包含空格或特殊字符的 Key 自动补全为 `['key']` 合法格式。
- [ ] **补全键盘交互与 IME 安全**：`↑/↓` 切换候选、`Tab` 接受补全、`Esc` 关闭浮层；未完成片段按 `Enter` 先补全，完整路径直接按 `Enter` 立即执行查询；中文输入法组合态按 `Enter` 不误触发执行。
- [ ] 粘贴非法 JSON 时不清空内容，准确提示错误行号与列号，且 JSONPath 输入不崩溃。
