# mTools 产品需求与技术规范文档（PRD）

| 文档属性 | 内容 |
| :--- | :--- |
| **项目名称** | mTools（暂定名，可按品牌需要调整） |
| **文档版本** | v1.0（MVP v0.1 研发基线） |
| **目标读者** | Rust 后端开发团队、前端开发团队、UI/UX 设计师、QA 测试团队 |
| **目标平台** | macOS（Tier-1，优先适配 Apple Silicon & Intel）；Windows / Linux（Tier-2 兼容） |

---

## 1. 产品背景与核心目标

开发者在日常工作中频繁使用 JSON 格式化、JSONPath 提取、JSON 对比等轻量级工具。在线网页工具存在隐私泄露风险且依赖网络，而传统本地工具往往界面陈旧、代码耦合度高、难以扩展。

**mTools** 旨在打造一款基于 **Rust** 的本地桌面小工具工作台，达成以下三大核心目标：

1. **网页导航式的高效入口**：应用启动后呈现分类清晰的功能导航页，用户可通过分类浏览或快捷键搜索直达目标工具。
2. **代码级模块完全隔离**：每个功能在代码层面均为独立模块，不同团队或开发者可并行新增、修改、重构各自模块，互不产生代码冲突与回归风险。
3. **苹果最新透明毛玻璃视觉体验**：整体 UI 遵循 Apple 最新液态玻璃（Liquid Glass）/ 透明毛玻璃设计语言，兼顾视觉精致度与代码阅读的高对比度清晰感。

---

## 2. 总体架构与模块化规范

### 2.1 技术架构建议

推荐采用 **Tauri v2 + Rust Cargo Workspace + React/TypeScript** 架构：

- **Rust 后端负责重逻辑**：所有 JSON 解析、Key 排序规范化、JSONPath 引擎、Diff 计算均放在 Rust 层执行，避免 JavaScript 处理大整数（超过 `2^53 - 1`）丢精度及大文本阻塞 UI 线程的问题。
- **Web 前端负责毛玻璃交互与编辑器渲染**：便于快速实现导航卡片布局、CSS 玻璃拟态层叠效果以及专业级代码高亮/Diff 渲染（如 CodeMirror 6）。

### 2.2 零耦合模块化契约（强制规范）

开发团队必须严格遵守以下模块隔离边界：

#### 2.2.1 后端 Rust 模块隔离（Cargo Workspace）

- 公共基础包 `crates/mtools-core` 仅定义通用 Trait、错误类型与元数据结构，**禁止反向依赖任何具体工具 Crate**。
- 每个功能模块独立为一个 Crate，位于 `crates/tools/tool-<module-name>/`（例如 `tool-json-format`、`tool-json-diff`）。
- **禁止工具 Crate 之间相互依赖**；若确有通用 JSON 底层辅助能力，需下沉至独立的公共库 Crate（如 `crates/mtools-json-shared`）。
- 标准模块 Trait 参考定义：

```rust
pub struct ToolMetadata {
    pub id: &'static str,          // 唯一标识，如 "json-formatter"
    pub name: &'static str,        // 显示名称
    pub category: &'static str,    // 所属分类 ID，如 "json"
    pub description: &'static str, // 一句话简介
    pub version: &'static str,
}

pub trait ToolModule: Send + Sync {
    fn metadata(&self) -> ToolMetadata;
}
```

#### 2.2.2 前端模块隔离与自动注册

- 每个工具在 `src/modules/<tool-id>/` 下独立维护全部 UI 组件、状态、工具函数与局部样式，**禁止跨模块 import 其他工具目录的文件**。
- 每个模块根目录必须提供 `manifest.ts`：

```ts
export interface ToolModuleManifest {
  id: string;                  // 与后端一致，如 'json-formatter'
  name: string;                // 如 'JSON 格式化'
  category: ToolCategoryId;    // 如 'json' | 'encoding' | 'text'
  description: string;         // 导航卡片副标题（建议 <= 28 字）
  icon: string;                // 图标标识或局部 SVG 组件
  keywords: string[];          // 用于全局搜索匹配的关键词，如 ['json', 'format', 'jsonpath']
  order?: number;              // 同分类内排序权重
  component: () => Promise<{ default: React.ComponentType }>; // 懒加载入口
}
```

- **自动发现机制**：主壳层通过 Vite `import.meta.glob('../modules/*/manifest.ts', { eager: true })` 自动扫描并生成导航卡片与路由映射。新增模块时无需修改首页导航或路由中心代码。
- **状态隔离**：每个模块的持久化配置（如缩进偏好、Diff 默认模式）统一通过壳层提供的 Storage API 按 `toolId` 命名空间隔离存储（如 `mtools:prefs:<tool-id>`）。

---

## 3. 视觉与交互设计规范（Apple 透明毛玻璃风格）

### 3.1 窗口与材质规范

- **原生窗口毛玻璃**：macOS 端通过 `window-vibrancy` / `NSVisualEffectView`（或 macOS 26+ Liquid Glass 玻璃材质 API）实现沉浸式透明标题栏（`titleBarStyle: Overlay`），红黄绿交通灯按钮与顶部工具栏自然对齐。
- **多层玻璃景深体系**：
  - **L0 窗口底层**：系统级半透明模糊，透出桌面壁纸色彩倾向。
  - **L1 侧边栏 / 导航区**：低不透明度毛玻璃面板（浅色模式 `rgba(255, 255, 255, 0.45)`，深色模式 `rgba(30, 30, 34, 0.48)`，`backdrop-filter: blur(24px) saturate(180%)`）。
  - **L2 功能卡片 / 工具面板**：中不透明度浮层玻璃，配以 `1px solid` 顶部与四周微妙高光描边（浅色 `rgba(255,255,255,0.65)`，深色 `rgba(255,255,255,0.14)`）与柔和环境投影。
  - **L3 代码编辑区（可读性优先）**：JSON 文本与 Diff 对比区采用较高不透明度的磨砂底板（浅色 `0.78–0.85`，深色 `0.72–0.80`），确保长时间阅读代码与 Diff 高亮色彩清晰不刺眼。
- **圆角与动效**：
  - 窗口圆角遵循系统原生规范；导航卡片圆角 `16px–20px`；输入框与按钮圆角 `10px–12px`（胶囊型或大圆角矩形）。
  - 卡片悬停（Hover）具备细腻的微抬升与边框高光增强动画（`150ms–220ms cubic-bezier(0.22, 1, 0.36, 1)`）。
- **主题适配**：默认跟随系统浅色/深色模式（`prefers-color-scheme`），支持右上角一键切换（自动 / 浅色 / 深色）。
- **字体规范**：UI 文本使用 `-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC"`；代码与 JSON 区域使用 `"SF Mono", "JetBrains Mono", Menlo, monospace`。

### 3.2 桌面导航工作台（主壳层）

1. **顶部栏**：左侧保留 macOS 窗口控制区及返回导航首页按钮；中间为全局搜索框（支持 `Cmd/Ctrl + K` 唤起，按名称、描述、关键词模糊搜索工具）；右侧为主题切换与设置入口。
2. **导航首页（类似网页导航）**：
   - 顶部或左侧提供**分类导航锚点/标签**（如：`全部`、`常用收藏`、`JSON 工具`；未来可扩展 `编码解码`、`文本处理` 等）。
   - 主区域按分类分组展示**毛玻璃功能卡片网格**（响应式 3–4 列，随窗口缩放自适应）。
   - 每张卡片包含：功能图标、标题、一句话功能说明、收藏星标按钮。点击卡片即进入该工具视图。
3. **多工具切换与状态保持**：
   - 进入工具后，顶部或侧边支持**多标签页（Tabs）**或快捷返回导航页。
   - 在已打开的工具间切换时，保留各自未清空的输入内容与配置选项，避免误丢数据。

---

## 4. 功能详细需求

### 4.1 模块一：JSON 字符串格式化与 JSONPath 筛选（`json-formatter`）

#### 4.1.1 核心使用流程

1. **粘贴即自动格式化**：
   - 用户在输入区（或主编辑区）粘贴任意 JSON 字符串后，系统**自动触发**解析与格式化，无需手动点击“格式化”按钮。
   - 提供顶部开关 `粘贴自动格式化`（默认开启），供需要手动编辑残缺 JSON 的用户按需关闭。
2. **格式化能力**：
   - **缩进配置**：支持 `2 空格`（默认）、`4 空格`、`Tab` 切换，切换后立即重排输出。
   - **常用快捷操作**：
     - `格式化 / 美化`（Pretty Print）
     - `压缩`（Minify，转为单行紧凑 JSON）
     - `反转义`（Unescape，自动识别并去除被额外引号包裹和转义的 JSON 字符串，如 `"{\"a\":1}"` -> `{"a": 1}`）
     - `按 Key 排序`（可选开关，默认关闭，开启后递归按字母序排列对象 Key）
     - `一键复制`、`清空`、`展开全部 / 折叠全部`
   - **代码阅读体验**：支持语法高亮（Key、String、Number、Boolean、Null 区分颜色）、行号显示、按层级折叠/展开对象与数组。
3. **语法错误诊断**：
   - 当输入内容不是合法 JSON 时，**不得清空用户输入**。
   - 在编辑区顶部或底部以柔和红色玻璃提示条展示精准错误信息（包含错误原因、行号与列号），并在对应行高亮错误标记。

#### 4.1.2 JSONPath 语法筛选

1. **交互布局**：
   - 在输出面板上方提供独立的 **JSONPath 筛选输入栏**（如占位提示：`输入 JSONPath 筛选，例如 $.store.book[*].author`）。
   - 输入框为空时，展示完整格式化后的 JSON；输入合法 JSONPath 表达式后，经防抖处理（建议 `150ms`）实时展示筛选结果。
2. **语法标准**：
   - 遵循 **RFC 9535 / 通用 JSONPath 规范**，后端使用 `serde_json_path` 解析执行，至少支持：
     - 根节点 `$`、子节点 `.key` / `['key']`
     - 递归下降 `..key`
     - 通配符 `*` / `[*]`
     - 数组索引 `[0]`、`[-1]`、切片 `[0:3]`、联合 `[0,2]`
     - 条件过滤表达式 `[?(@.price < 10 && @.active == true)]`
3. **筛选结果展示与辅助功能**：
   - 状态徽章：实时显示命中数量（如 `匹配 5 项` 或 `无匹配结果`）。
   - **单结果解包选项**：默认以 JSON 数组返回所有匹配项；提供可选开关 `单条匹配自动解包`（仅命中 1 项时直接输出该值而非 `[value]`）。
   - **错误反馈**：JSONPath 语法错误时在输入框下方内联提示，不影响原始 JSON 内容。
   - **快捷语法提示（Cheatsheet）**：输入栏右侧提供 `?` 图标，点击弹出毛玻璃浮层展示常用 JSONPath 语法示例，点击示例可一键填入测试。
   - **一键复制筛选结果**：支持直接复制当前筛选输出的 JSON。

#### 4.1.3 后端 IPC 接口规范（Tauri Commands）

```ts
// 1. 格式化 / 压缩 / 校验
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
  output?: string;        // 筛选结果格式化后的 JSON 字符串
  error?: {
    type: 'INVALID_JSON' | 'INVALID_JSONPATH';
    message: string;
  };
}
```

---

### 4.2 模块二：JSON 智能对比（`json-diff`）

#### 4.2.1 核心布局与类 Git Diff 能力

1. **双输入与对比视图**：
   - 支持左右双栏粘贴两段 JSON（左侧：`原始 JSON / Left`，右侧：`目标 JSON / Right`）。
   - 顶部工具栏提供：`粘贴自动对比`（默认开启）、`左右互换`、`各自格式化`、`清空全部`、`视图切换（并排对比 / 行内合并）`。
2. **类 Git Diff 视觉标识**：
   - **新增行（Added）**：绿色半透明背景 + 行首 `+` 标识。
   - **删除行（Removed）**：红色半透明背景 + 行首 `-` 标识。
   - **修改行（Modified）**：对应行高亮，并对**行内具体变更的字符/值片段**做加深色块标记（Inline Token/Char Diff），快速定位修改点。
   - **未变更区块折叠**：连续未变更行数超过阈值（默认上下保留 3 行上下文）时自动折叠，显示 `展开未变更的 N 行`，支持点击展开或顶部一键 `展开全部 / 仅看差异`。
3. **差异统计与导航**：
   - 顶部汇总徽章展示：`+N 新增`、`-M 删除`、`~K 修改`（或 `完全一致` 绿色状态提示）。
   - 提供 `上一处差异 (Shift+F7)` / `下一处差异 (F7)` 快速跳转按钮。

#### 4.2.2 严格模式 vs 不严格模式（Key 顺序处理 — 核心规则）

工具栏必须提供显式的模式切换控件，默认选中**不严格模式**：

| 模式 | 选项状态 | 核心判定逻辑 | 典型示例：`{"a":1,"b":2}` vs `{"b":2,"a":1}` |
| :--- | :--- | :--- | :--- |
| **不严格模式（默认）** | `忽略 Key 顺序（默认）` | 关注 JSON 语义等价性。若两个对象包含完全相同的 Key 与 Value，仅 Key 排列顺序不同，视为**完全一致（无差异）**。 | **无差异（完全一致）** |
| **严格模式** | `严格模式（校验 Key 顺序）` | 普通顺序敏感 Diff。保留各自原始 Key 顺序，Key 顺序不同即判定为**存在差异**并按 Git Diff 规则高亮。 | **有差异（标红/标绿展示顺序变化）** |

**Rust 后端实现规范（确保行为确定无歧义）**：

1. **不严格模式（Non-Strict / Canonical Mode，默认）**：
   - 使用 `serde_json` 将左右两侧字符串解析为 JSON AST。
   - 对 AST 执行**递归规范化（Canonicalize）**：
     - 对所有 `Object` 节点（含嵌套对象及数组内部的对象），按 Key 字典序（`BTreeMap`）递归排序。
     - 对 `Array` 节点，**默认保持元素原始顺序**（在 JSON 语义中数组顺序是有意义的；如需扩展，可在高级选项中提供独立的 `忽略数组顺序` 开关，默认关闭）。
   - 将规范化后的两侧 AST 以统一缩进（如 2 空格）序列化为标准格式化文本。
   - 使用 `similar` Crate 执行行级与行内字符级 Diff，输出结构化 Hunks。
   - **体验细节**：若两侧原始文本不同，但规范化后完全一致，顶部状态栏应提示：`两个 JSON 语义完全一致（已忽略 Key 顺序或空白格式差异）`。

2. **严格模式（Strict Mode）**：
   - 启用 `serde_json` 的 `preserve_order` 特性（底层使用 `IndexMap`），解析时**严格保留原始 Key 顺序**。
   - 默认提供 `统一缩进后严格对比`（消除纯空格/换行噪音，同时严格保留 Key 顺序与数组顺序），并在高级设置中可选 `纯文本逐字 Diff`（连空白与换行也严格比对）。
   - 使用 `similar` Crate 计算行级与行内 Diff。

3. **非法 JSON 降级策略**：
   - 若任一侧输入不是合法 JSON：
     - 界面清晰标注哪一侧存在 JSON 语法错误及具体行列位置。
     - 提供一键 `降级为纯文本 Git Diff` 按钮（不阻断用户临时比对残缺 JSON 或日志文本的需求）。

#### 4.2.3 后端 IPC 接口规范（Tauri Commands）

```ts
// Command: json_diff
interface JsonDiffRequest {
  left: string;
  right: string;
  mode: 'non_strict' | 'strict'; // 默认 'non_strict'
  strictPreserveWhitespace?: boolean; // 仅 strict 模式生效，默认 false
  indent: 'space2' | 'space4';
  contextLines?: number; // 折叠上下文行数，默认 3
}

type DiffLineKind = 'equal' | 'insert' | 'delete' | 'replace';

interface InlineHighlight {
  start: number; // UTF-16 或字符偏移（前后端需对齐，建议统一为字符索引）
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

## 5. 非功能性需求

| 维度 | 具体指标与要求 |
| :--- | :--- |
| **性能要求** | 应用冷启动时间 `< 1.5s`；`1MB` JSON 格式化 `< 100ms`；`1MB` JSON 对比 `< 200ms`；单文件支持至 `10MB` 不卡死主线程（超大文本建议自动关闭部分实时高亮或启用虚拟滚动）。 |
| **数值精度** | 必须避免经过 JS `JSON.parse` 导致 64 位长整型（如雪花 ID `1844674407370955161`）精度丢失。解析、格式化、JSONPath 与 Diff 全链路在 Rust 侧完成，前端仅接收格式化后的字符串。 |
| **离线与隐私** | 100% 本地运行，不发起任何外部网络请求，不上传用户粘贴的任何数据。 |
| **快捷键支持** | `Cmd/Ctrl + K` 全局搜索工具；`Cmd/Ctrl + W` 关闭当前工具标签；`Cmd/Ctrl + Shift + C` 复制当前结果。 |
| **跨平台兜底** | macOS 启用原生 Vibrancy 透明毛玻璃；Windows 11 降级适配 Mica/Acrylic；不支持系统模糊的环境优雅降级为高质感半透明渐变背景，不出现黑屏或闪烁。 |

---

## 6. QA 验收标准（MVP v0.1）

### 6.1 架构与外观验收
- [ ] 新增一个测试模块（独立后端 Crate + 前端 `src/modules/demo/`）时，无需修改 `json-formatter`、`json-diff` 及导航页核心渲染代码即可在首页自动出现入口卡片。
- [ ] macOS 浅色与深色模式下均呈现透明毛玻璃质感，窗口拖动与缩放流畅无撕裂，JSON 代码与 Diff 色彩对比度清晰易读。

### 6.2 JSON 格式化与 JSONPath 验收
- [ ] 粘贴压缩的单行 JSON 字符串后自动完成格式化并正确高亮。
- [ ] 粘贴包含 19 位长整型 ID（如 `{"id": 1234567890123456789}`）的 JSON，格式化与筛选后数字精确无损。
- [ ] 粘贴非法 JSON 时不清空内容，并准确提示错误行号/列号。
- [ ] 输入 `$.store.book[*].author`、`$..price`、`$.items[?(@.count > 1)]` 等 JSONPath 表达式均能实时返回准确结果与匹配条数。

### 6.3 JSON 对比验收
- [ ] **不严格模式（默认）**：对比 `{"a":1,"b":{"d":4,"c":3}}` 与 `{"b":{"c":3,"d":4},"a":1}`，判定为**完全一致（无差异）**并给出清晰提示。
- [ ] **不严格模式（嵌套数组内对象）**：对比 `[{"b":2,"a":1}]` 与 `[{"a":1,"b":2}]`，判定为**完全一致**；但对比 `[1, 2]` 与 `[2, 1]`，正确标出数组元素顺序差异。
- [ ] **严格模式**：切换至严格模式后，对比 `{"a":1,"b":2}` 与 `{"b":2,"a":1}`，正确以红/绿类 Git Diff 标识展示差异。
- [ ] 并排视图与行内合并视图切换正常，支持差异上下跳转及未变更区块折叠/展开。
- [ ] 任一侧输入非法 JSON 时提示具体报错侧与行列号，并可一键降级为纯文本 Diff。
