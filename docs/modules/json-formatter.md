# JSON 字符串格式化与 JSONPath 筛选（`json-formatter`）

| 元数据 | 内容 |
| :--- | :--- |
| **`tool-id`** | `json-formatter` |
| **所属分类** | `json`（JSON 工具） |
| **目标版本** | `v0.1` |
| **当前状态** | `已上线` |
| **后端 Crate** | `crates/tools/tool-json-format` |
| **前端目录** | `src/modules/json-formatter/` |
| **导航卡片简介** | 粘贴自动美化 JSON，支持语法校验与 JSONPath 实时筛选 |
| **搜索关键词** | `["json", "format", "pretty", "minify", "jsonpath", "格式化", "筛选"]` |

---

## 1. 背景与目标场景

开发者在排查接口响应、日志或配置文件时，经常需要快速将压缩或转义后的 JSON 字符串美化阅读，并从中提取特定字段（如列表中的所有 ID 或满足条件的节点）。本模块提供纯本地、无损精度的 JSON 自动格式化与 JSONPath 实时筛选能力。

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

1. **独立筛选栏**：位于输出区上方，占位提示如 `输入 JSONPath 筛选，例如 $.store.book[*].author`。
2. **实时计算**：输入为空时展示完整格式化 JSON；输入表达式后经防抖（`150ms`）实时展示筛选结果与命中条数徽章（如 `匹配 5 项` / `无匹配结果`）。
3. **辅助能力**：
   - `单条匹配自动解包` 开关（默认关闭；开启后当仅命中 1 项时直接输出该值而非单元素数组 `[value]`）。
   - 右侧 `?` 按钮弹出毛玻璃语法速查卡片（Cheatsheet），点击常用示例可一键填入。
   - 支持一键复制当前筛选后的 JSON 结果。

---

## 3. 核心业务规则与边界条件

- **JSONPath 标准**：后端采用 `serde_json_path`（遵循 RFC 9535），必须支持根节点 `$`、点号/括号访问 `.key` / `['key']`、递归下降 `..key`、通配符 `*` / `[*]`、数组索引与切片 `[0]` / `[-1]` / `[0:3]`、联合 `[0,2]` 及条件过滤 `[?(@.price < 10 && @.active == true)]`。
- **反转义规则**：当开启或点击 `反转义` 时，能够识别外层带引号且内部转义的 JSON 字符串（例如 `"{\"a\":1,\"b\":\"hi\"}"`），先解包还原再格式化为合法 JSON。
- **64 位整数无损**：严禁经由前端 JS `JSON.parse` 处理原始文本，所有解析、排序、压缩与 JSONPath 查询全部在 Rust 侧完成。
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
```

---

## 5. 异常与降级策略

- **非法 JSON 输入**：**严禁清空用户输入**；顶部/底部展示柔和红色毛玻璃错误提示条，注明具体错误原因及行号/列号，并在编辑器对应行标红高亮。
- **非法 JSONPath 表达式**：仅在筛选输入框下方内联提示语法错误，不影响主编辑区中的原始 JSON 内容。
- **大文本保护**：单次输入超过 2MB 时自动关闭实时逐键重算（保留粘贴触发与手动触发），保障界面流畅。

---

## 6. QA 验收清单

- [ ] 粘贴压缩的单行 JSON 字符串后自动完成美化并正确语法高亮。
- [ ] 粘贴含 19 位长整型 ID（如 `{"id": 1234567890123456789}`）的 JSON，格式化与 JSONPath 提取后数值精确无损。
- [ ] 粘贴被转义的 JSON 字符串（如 `"{\"a\":1}"`），点击反转义后正确还原并美化。
- [ ] 输入 `$.store.book[*].author`、`$..price`、`$.items[?(@.count > 1)]` 等表达式均能实时输出准确结果与匹配条数。
- [ ] 粘贴非法 JSON 时不清空内容，准确提示错误行号与列号。
