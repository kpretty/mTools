# JSON 智能对比（`json-diff`）

| 元数据 | 内容 |
| :--- | :--- |
| **`tool-id`** | `json-diff` |
| **所属分类** | `json`（JSON 工具） |
| **目标版本** | `v0.1` |
| **当前状态** | `待开发` |
| **后端 Crate** | `crates/tools/tool-json-diff` |
| **前端目录** | `src/modules/json-diff/` |
| **导航卡片简介** | 类 Git Diff 彩色对比两段 JSON，支持忽略 Key 顺序与严格模式 |
| **搜索关键词** | `["json", "diff", "compare", "git", "对比", "比较"]` |

---

## 1. 背景与目标场景

开发与测试过程中常需比对新旧接口返回、不同环境配置或序列化前后的两段 JSON。由于不同语言/框架序列化后的 Object Key 顺序往往不一致，普通文本 Diff 会产生大量噪音。本模块提供类 Git Diff 的彩色差异视图，并默认支持语义级（忽略 Key 顺序）对比，同时保留严格顺序对比选项。

---

## 2. 界面布局与核心交互流程

1. **双栏输入与快捷操作**：
   - 左右双栏分别粘贴 `原始 JSON (Left)` 与 `目标 JSON (Right)`，支持**粘贴自动触发对比**（默认开启）。
   - 工具栏操作：`对比模式切换（忽略 Key 顺序 [默认] / 严格模式）`、`视图切换（并排对比 [默认] / 行内合并）`、`左右互换`、`各自格式化`、`展开全部 / 仅看差异`、`清空全部`。
2. **类 Git Diff 视觉标识**：
   - **新增行（Added）**：绿色半透明背景 + 行首 `+` 标识。
   - **删除行（Removed）**：红色半透明背景 + 行首 `-` 标识。
   - **修改行（Modified）**：对应行高亮，并对**行内发生变更的具体字符/值片段**加深色块标示（Inline Diff）。
   - **未变更区块折叠**：连续未变更行数超过上下文阈值（默认保留上下各 3 行）时自动折叠，显示 `展开未变更的 N 行`。
3. **差异汇总与导航**：
   - 顶部统计徽章：`+N 新增`、`-M 删除`、`~K 修改`（无差异时显示绿色 `完全一致` 提示条）。
   - 差异跳转按钮：`上一处差异 (Shift+F7)` / `下一处差异 (F7)`。

---

## 3. 核心业务规则与边界条件（严格 vs 不严格模式）

| 对比模式 | 界面文案 | 判定逻辑 | 示例：`{"a":1,"b":2}` vs `{"b":2,"a":1}` |
| :--- | :--- | :--- | :--- |
| **不严格模式（默认）** | `忽略 Key 顺序（默认）` | 关注 JSON 语义等价性。两个对象 Key/Value 完全一致、仅 Key 顺序不同时，判定为**完全一致（无差异）**。 | **无差异（完全一致）** |
| **严格模式** | `严格模式（校验 Key 顺序）` | 顺序敏感的普通 Diff。严格保留各自原始 Key 顺序，顺序不同即标为差异。 | **有差异（红/绿高亮顺序变化）** |

### Rust 后端实现规范

1. **不严格模式（`non_strict`，默认）**：
   - 解析左右两侧 JSON AST，执行**递归规范化（Canonicalize）**：所有 `Object`（包含嵌套对象与数组内的对象）按 Key 字典序（`BTreeMap`）递归重排。
   - **`Array` 元素顺序默认保持不变**（JSON 语义中数组顺序有意义；如需扩展，可在高级选项提供独立的 `忽略数组顺序` 开关，默认关闭）。
   - 以统一缩进（如 2 空格）序列化后，使用 `similar` Crate 执行行级与行内字符级 Diff。
   - **正向反馈细节**：若原始文本不同但规范化后完全一致，状态栏提示：`两个 JSON 内容完全一致（已忽略 Key 顺序或空白格式差异）`。
2. **严格模式（`strict`）**：
   - 启用 `serde_json` 的 `preserve_order` 特性（基于 `IndexMap`）解析，严格保留原始 Key 顺序。
   - 默认以统一缩进输出后执行 Diff（过滤纯空格噪音但严格保留 Key 与数组顺序）；高级选项可选 `严格保留原始空白（纯文本 Diff）`。
3. **64 位整数无损**：全流程在 Rust 侧完成解析与 Diff，确保长整型不失真。

---

## 4. 前后端 IPC 接口契约（Tauri Commands）

```ts
// Command: json_diff
interface JsonDiffRequest {
  left: string;
  right: string;
  mode: 'non_strict' | 'strict';       // 默认 'non_strict'
  strictPreserveWhitespace?: boolean;  // 仅 strict 模式生效，默认 false
  indent: 'space2' | 'space4';
  contextLines?: number;               // 折叠上下文保留行数，默认 3
}

type DiffLineKind = 'equal' | 'insert' | 'delete' | 'replace';

interface InlineHighlight {
  start: number; // 字符索引偏移（前后端统一按 UTF-16 或 Unicode 标量对齐）
  end: number;
  kind: 'insert' | 'delete';
}

interface DiffLine {
  kind: DiffLineKind;
  leftLineNo?: number;
  rightLineNo?: number;
  leftText?: string;
  rightText?: string;
  leftHighlights?: InlineHighlight[];
  rightHighlights?: InlineHighlight[];
}

interface JsonDiffResponse {
  ok: boolean;
  isIdentical: boolean;
  ignoredOrderOrFormat?: boolean; // 不严格模式下原始文本不同但语义一致时为 true
  stats: {
    added: number;
    removed: number;
    modified: number;
  };
  lines: DiffLine[];
  error?: {
    side: 'left' | 'right' | 'both';
    message: string;
    line?: number;
    column?: number;
  };
}
```

---

## 5. 异常与降级策略

- **单侧或双侧非法 JSON**：明确提示出错侧（左侧 / 右侧 / 两侧）与具体行列号，不清空已输入文本。
- **一键降级**：当存在非法 JSON 时，在报错条提供 `降级为纯文本 Git Diff` 按钮，允许用户继续比对残缺 JSON 或日志片段。
- **单侧为空**：提示等待另一侧输入，不报语法错误。

---

## 6. QA 验收清单

- [ ] **不严格模式（默认）**：对比 `{"a":1,"b":{"d":4,"c":3}}` 与 `{"b":{"c":3,"d":4},"a":1}`，判定为**完全一致**并提示已忽略 Key 顺序差异。
- [ ] **嵌套数组内对象**：不严格模式下对比 `[{"b":2,"a":1}]` 与 `[{"a":1,"b":2}]` 判定为**完全一致**；但对比 `[1, 2]` 与 `[2, 1]` 正确标出数组顺序差异。
- [ ] **严格模式**：切换至严格模式后对比 `{"a":1,"b":2}` 与 `{"b":2,"a":1}`，以红/绿类 Git Diff 样式正确高亮差异。
- [ ] **视图与导航**：并排对比与行内合并视图切换正常，支持未变更区块折叠展开及上/下一处差异跳转。
- [ ] **异常降级**：任意一侧粘贴非法 JSON 时准确标注出错侧与行列号，点击降级后可正常展示纯文本 Git Diff。
