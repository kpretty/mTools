# mTools

基于 **Rust** 开发的现代化桌面端开发效率工具箱。应用打开即是一个类似网页导航的分类功能工作台，采用**苹果最新透明毛玻璃（Liquid Glass）**设计风格，底层采用**高内聚、零耦合的模块化架构**——每个功能都是独立模块，新增或修改任一功能均不影响其他模块。

---

## 核心特性

- **导航式工作台**：打开即见清晰分类的功能入口卡片，支持快捷键全局搜索（`Cmd/Ctrl + K`）、收藏置顶与快速切换。
- **独立模块化架构**：前后端均按功能拆分独立模块（Rust Cargo Workspace 独立 Crate + 前端自动注册模块），新增或迭代工具无需修改核心框架或其他工具代码。
- **Apple 透明毛玻璃美学**：深度适配 macOS 液态玻璃 / 透明毛玻璃质感（原生窗口 Vibrancy + 多层半透明玻璃材质 + 细腻高光描边），完整支持浅色与深色模式。
- **全局设置（自由字号 + 本机字体）**：顶部栏内置 L2 毛玻璃设置面板，支持用户自由输入基准字号（`8–48 px`，基于 CSS 变量全局按比例派生并同步刷新 CodeMirror 6 编辑器，无预设档位）以及从本机已安装字体中分别选择界面字体与代码字体（等宽优先、实时预览、无闪烁持久化与缺失字体自动回退）。
- **纯本地高性能处理**：所有解析、筛选与对比计算均在 Rust 本地执行，无需联网，兼顾大文本性能与数据隐私安全。

### 内置功能模块

| 模块 | 分类 | 功能说明 |
| :--- | :--- | :--- |
| **JSON 格式化与筛选** (`json-formatter`) | JSON 工具 | 粘贴 JSON 自动校验与美化，支持语法高亮、节点折叠、压缩/反转义、按 Key 排序与超长数值无损；内置 **JSONPath** 筛选，支持**按回车生效**及**基于当前真实 JSON 数据的实时关键词补全**（对象字段、递归 `..`、数组操作与 `[?(@.` 条件过滤）。 |
| **JSON 智能对比** (`json-diff`) | JSON 工具 | 粘贴两段 JSON 进行类 **Git Diff** 颜色高亮对比（支持并排/行内视图、差异块跳转与折叠）。内置**不严格模式（默认，忽略 Key 顺序）**与**严格模式（校验 Key 顺序）**切换。 |
| **时间戳转换** (`timestamp-converter`) | 时间转换 | 实时时间戳监控栏（秒/毫秒切换、暂停与复制）、全量 **IANA 时区**模糊搜索与夏令时支持、时间戳 ⇄ 日期双向自动识别转换，以及按行混合批量转换。 |
| **SQL 美化** (`sql-formatter`) | SQL 工具 | 通用 SQL 原地美化与压缩，优先兼容 **Spark SQL / Hive SQL / Impala SQL**（反引号、`${dt}` 变量、`LATERAL VIEW`、`DISTRIBUTE BY`、`INSERT OVERWRITE` 等）；内置可扩展格式化模板（≤3 字段同行、WHERE ≤2 条件同行、`AS` 别名 Tab 对齐、多语句空行与注释保留）、`sqlparser` 粘贴自动语法校验、关键词专属大小写切换、子查询层级折叠、括号配对柔和高亮与常驻查找替换。 |
| **MD5 计算** (`md5`) | 编码解码 | 纯本地实时 MD5 摘要计算，按 UTF-8 原文无裁剪计算，支持 **32 位小写（默认）/ 32 位大写 / 16 位小写 / 16 位大写** 4 种输出变体切换、粘贴即算与 150ms 防抖、大文本（>2MB）降级显式触发与 10MB 保护，并次要弱化展示可复制的 **MD5 的 MD5**（固定 32 位小写二次摘要）。 |

---

## 产品功能截图

### 导航工作台首页
![mTools 导航工作台首页](./docs/assets/screenshots/home-dashboard.png)

### JSON 格式化与筛选
![JSON 格式化与筛选](./docs/assets/screenshots/json-formatter.png)

### JSON 智能对比
![JSON 智能对比](./docs/assets/screenshots/json-diff.png)

### 时间戳转换
![时间戳转换](./docs/assets/screenshots/timestamp-converter.png)

### SQL 美化（Spark / Hive / Impala）
![SQL 美化](./docs/assets/screenshots/sql-formatter.png)

---

## 技术栈

为兼顾 Rust 的高性能本地计算、完善的模块隔离以及苹果最新透明毛玻璃视觉表现，项目采用以下技术架构：

| 层级 | 技术选型 | 说明 |
| :--- | :--- | :--- |
| **桌面框架** | [Tauri v2](https://v2.tauri.app/) | 轻量级 Rust 桌面应用框架，原生支持 macOS 窗口透明、原生菜单栏与 Vibrancy 扩展 |
| **后端核心** | Rust (Cargo Workspace) | 按功能拆分为独立 Crate，统一实现 `ToolModule` Trait |
| **核心引擎** | `serde_json` (`preserve_order` / `arbitrary_precision`)、`serde_json_path`、`similar`、`chrono` + `chrono-tz`、`sqlparser` | 无损精度 JSON 解析、RFC 9535 JSONPath 查询与智能补全、类 Git Diff 算法、全量 IANA 时区转换及多方言 SQL 文法解析与美化 |
| **窗口毛玻璃** | `window-vibrancy` / macOS `NSVisualEffectView` | 实现原生窗口底层半透明模糊、自适应浅深色主题及 macOS 应用图标/About 面板适配 |
| **前端界面** | React 18 / TypeScript / Vite / Tailwind CSS v4 | 构建 Liquid Glass 风格导航卡片、多标签工作台与响应式工具面板 |
| **代码编辑器** | CodeMirror 6 | 提供 JSON / SQL 语法高亮、节点与子查询折叠、括号配对高亮、常驻查找替换、行号定位与 Diff 视图渲染 |

---

## 项目结构

```text
mtools/
├── README.md
├── docs/
│   ├── README.md                     # 文档规范、总索引与模块状态表
│   ├── platform/                     # 平台基座规范（架构、毛玻璃视觉、全局设置、非功能基线）
│   └── modules/                      # 独立功能模块 PRD（含 _template.md 模板）
├── Cargo.toml                        # Rust Workspace 根配置
├── crates/
│   ├── mtools-core/                  # 核心抽象：ToolModule Trait、统一错误码、公共模型
│   └── tools/                        # 【后端功能模块目录】新增功能在此添加独立 Crate
│       ├── tool-json-format/         # 模块 1：JSON 格式化、JSONPath 筛选与实时补全引擎
│       ├── tool-json-diff/           # 模块 2：JSON 严格/不严格 Diff 引擎
│       ├── tool-timestamp-converter/ # 模块 3：时间戳与 IANA 时区双向/批量转换引擎
│       ├── tool-sql-formatter/       # 模块 4：多方言 SQL 美化、模板、压缩与 sqlparser 校验引擎
│       └── tool-md5/                 # 模块 5：纯本地 MD5 与 MD5(MD5) 摘要计算引擎
├── src-tauri/                        # Tauri 壳工程（产物名 mTools）：毛玻璃、IPC、原生菜单
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   └── src/
│       ├── main.rs
│       ├── lib.rs                    # 应用入口与 Tauri Command 挂载
│       ├── fonts.rs                  # 纯本地系统已安装字体枚举（shell_list_fonts）
│       ├── menu.rs                   # macOS 原生菜单栏与 About mTools 面板配置
│       ├── registry.rs               # 集中汇总各工具 Crate 与平台壳层的命令和元信息
│       └── window.rs                 # macOS 透明毛玻璃窗口与应用图标初始化
└── src/                              # 前端源码
    ├── main.tsx
    ├── App.tsx
    ├── styles/
    │   └── glass-theme.css           # Apple 透明毛玻璃 Design Tokens（浅色/深色、全局字号派生变量）
    ├── shell/                        # 主壳层：导航首页、分类栏、全局搜索、标签页、全局设置面板
    ├── core/
    │   ├── module-registry.ts        # 基于 import.meta.glob 的前端模块自动发现机制
    │   └── settings.ts               # 全局字号/字体校验、样式应用、持久化与字体列表拉取
    └── modules/                      # 【前端功能模块目录】新增功能在此添加独立目录
        ├── json-formatter/           # 模块 1 前端实现（含 JsonPathInput 智能补全）
        │   ├── manifest.ts           # 模块元信息（ID、分类、图标、路由组件）
        │   ├── index.tsx             # 独立页面与局部状态
        │   └── JsonPathInput.tsx     # JSONPath 回车生效与补全下拉浮层组件
        ├── json-diff/                # 模块 2 前端实现
        │   ├── manifest.ts
        │   └── index.tsx
        ├── timestamp-converter/      # 模块 3 前端实现
        │   ├── manifest.ts
        │   ├── index.tsx
        │   └── TimezoneSelector.tsx  # IANA 时区模糊搜索选择器
        ├── sql-formatter/            # 模块 4 前端实现（SQL 美化工作区）
        │   ├── manifest.ts
        │   ├── index.tsx
        │   ├── SqlEditor.tsx         # CodeMirror 6 SQL 高亮、子查询折叠与括号配对组件
        │   └── FindReplaceBar.tsx    # 常驻查找替换栏组件
        └── md5/                      # 模块 5 前端实现（MD5 计算工作区）
            ├── manifest.ts
            ├── api.ts
            ├── index.tsx
            └── VariantSelector.tsx   # L2 毛玻璃输出格式自定义下拉选择器
```

---

## 模块扩展规范（新增一个工具只需 3 步）

本项目的核心工程原则是**新增或修改单个模块时，不侵入其他任何模块的代码**：

1. **后端新增独立 Crate**：在 `crates/tools/tool-<name>/` 下创建新 Crate，实现 `mtools-core` 定义的 `ToolModule` Trait 并导出 Tauri Commands，仅在 `src-tauri/src/registry.rs` 中注册一次。
2. **前端新增独立模块目录**：在 `src/modules/<tool-id>/` 下创建 `manifest.ts`（声明工具 ID、名称、所属分类、图标、搜索关键词与懒加载组件）与 `index.tsx`。
3. **自动接入导航工作台**：前端 `src/core/module-registry.ts` 通过 `import.meta.glob('../modules/*/manifest.ts', { eager: true })` 自动扫描并挂载到对应分类的导航卡片与路由中，**无需手动修改导航页或全局路由表**。

---

## 快速开始（面向开发团队）

### 环境要求

- **Rust**：`1.80+`（推荐使用 `rustup` 管理）
- **Node.js**：`20+` 与 `pnpm`（`9+`）
- **macOS**：Xcode Command Line Tools（macOS 14+ 推荐，以获得最佳毛玻璃效果）

### 本地开发

```bash
# 1. 安装前端依赖
pnpm install

# 2. 启动 Tauri 桌面端开发模式（前后端热更新）
pnpm tauri dev

# 3. 运行 Rust 单元测试（验证各工具 Crate 核心逻辑）
cargo test --workspace

# 4. 构建 macOS 发布包 (.app / .dmg)
pnpm tauri build
```

---

## 相关文档

本项目采用**平台基座规范 + 独立功能模块文档**的同构组织标准，完整入口见 **[docs/README.md](./docs/README.md)**：

- **平台基座规范**：[架构与模块化契约](./docs/platform/architecture.md) · [Apple 透明毛玻璃视觉规范](./docs/platform/design-system.md) · [全局设置（字体大小 / 字体样式）](./docs/platform/settings.md) · [非功能与质量基线](./docs/platform/nfr.md)
- **功能模块需求**：[JSON 格式化与筛选](./docs/modules/json-formatter.md) · [JSON 智能对比](./docs/modules/json-diff.md) · [时间戳转换](./docs/modules/timestamp-converter.md) · [SQL 美化](./docs/modules/sql-formatter.md) · [MD5 计算](./docs/modules/md5.md)
- **新增功能模板**：[docs/modules/_template.md](./docs/modules/_template.md)

---

## 迭代规划

- **v0.1（已上线）**：搭建 Apple Liquid Glass 桌面主壳与自动发现模块架构，上线 `JSON 格式化与筛选` 及 `JSON 智能对比`。
- **v0.2（已上线）**：上线 `时间戳转换` 模块（IANA 时区搜索与批量转换）与 `SQL 美化` 模块（Spark/Hive/Impala 多方言格式化、模板扩展、`sqlparser` 语法校验、子查询折叠与常驻查找替换）；优化 `JSON 格式化` 的 JSONPath 交互（回车生效 + 基于真实 JSON 数据的实时补全）；完善 macOS 原生应用图标、菜单栏与 About 面板体验。
- **v0.3（进行中）**：已上线全局设置（顶栏 L2 毛玻璃设置面板、手动 `8–48 px` 全局基准字号缩放与本机已安装界面/代码字体自由切换）与 `MD5 计算` 模块（32/16 位大小写变体切换、自定义 L2 毛玻璃下拉选择器、粘贴即算与 `MD5(MD5)` 次要摘要）；后续按独立模块持续扩展编码/解码（Base64/URL/JWT）、正则测试、文本 Diff 等开发常用小工具。
