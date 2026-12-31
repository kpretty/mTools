# 平台架构与模块化契约规范

> 本文档为 mTools 平台级技术基座规范，所有功能模块开发团队必须严格遵守其中的隔离边界与注册契约。

---

## 1. 推荐技术栈与职责划分

推荐采用 **Tauri v2 + Rust Cargo Workspace + React / TypeScript** 架构：

| 层级 | 技术选型 | 职责边界 |
| :--- | :--- | :--- |
| **桌面壳层** | Tauri v2 + `window-vibrancy` | 原生窗口生命周期、macOS 透明毛玻璃材质、菜单栏与系统快捷键 |
| **核心计算（后端）** | Rust（Cargo Workspace） | 所有数据解析、转换、校验、Diff、查询等重计算逻辑；保障性能与 64 位整数无损精度 |
| **交互呈现（前端）** | React 18+ / TypeScript / Vite / Tailwind CSS | Apple 透明毛玻璃 UI 渲染、导航工作台、局部交互状态与代码编辑器呈现 |
| **代码编辑器** | CodeMirror 6（或 Monaco Editor） | 语法高亮、行号、节点折叠与 Git Diff 视图展示 |

---

## 2. 代码级零耦合模块化规范（强制）

本项目核心原则：**每个功能在代码层面均为独立模块，新增或修改任一模块不得影响其他模块。**

### 2.1 后端 Rust 模块隔离（Cargo Workspace）

```text
Cargo.toml                        # Workspace 根配置
crates/
├── mtools-core/                  # 公共抽象：ToolModule Trait、统一错误模型、元数据定义
└── tools/                        # 【后端功能模块目录】1 个功能 = 1 个独立 Crate
    ├── tool-json-format/
    └── tool-json-diff/
src-tauri/
└── src/
    ├── registry.rs               # 唯一集中注册点：汇总所有工具 Crate 的 Tauri Commands
    └── window.rs                 # 窗口初始化与毛玻璃配置
```

**强制约束**：
1. `crates/mtools-core` 仅定义公共 Trait 与数据结构，**严禁反向依赖**任何具体工具 Crate。
2. **严禁工具 Crate 之间相互依赖**。若多个工具确需复用底层纯算法，必须抽离至独立的共享库 Crate（如 `crates/mtools-shared-json`）。
3. 每个工具 Crate 必须实现 `ToolModule` Trait：

```rust
pub struct ToolMetadata {
    pub id: &'static str,          // 全局唯一 kebab-case，如 "json-formatter"
    pub name: &'static str,        // 显示名称
    pub category: &'static str,    // 所属分类 ID，如 "json"
    pub description: &'static str, // 一句话功能简介
    pub version: &'static str,     // 语义化版本号
}

pub trait ToolModule: Send + Sync {
    fn metadata(&self) -> ToolMetadata;
}
```

### 2.2 前端模块隔离与自动发现

```text
src/
├── shell/                        # 主壳层：导航首页、分类筛选、全局搜索、多标签页容器
├── core/
│   └── module-registry.ts        # 自动扫描并注册所有前端模块
├── styles/
│   └── glass-theme.css           # 全局 Apple 毛玻璃 Design Tokens
└── modules/                      # 【前端功能模块目录】1 个功能 = 1 个独立目录
    ├── json-formatter/
    │   ├── manifest.ts           # 模块声明（必填）
    │   └── index.tsx             # 懒加载页面入口（必填）
    └── json-diff/
        ├── manifest.ts
        └── index.tsx
```

**强制约束**：
1. **严禁跨模块引用**：`src/modules/A/` 下的任何代码不得 `import` `src/modules/B/` 中的文件。
2. **标准 `manifest.ts` 契约**：

```ts
export type ToolCategoryId = 'json' | 'sql' | 'encoding' | 'text' | 'time' | 'network' | 'other';

export interface ToolModuleManifest {
  id: string;                  // 必须与后端 tool-id 及文档文件名一致
  name: string;                // 导航卡片标题
  category: ToolCategoryId;    // 所属分类
  description: string;         // 导航卡片副标题（建议 <= 28 字）
  icon: string;                // 图标标识或局部 SVG 组件
  keywords: string[];          // 全局搜索匹配关键词
  order?: number;              // 同分类内排序权重（数字越小越靠前）
  component: () => Promise<{ default: React.ComponentType }>; // 懒加载入口
}
```

3. **零侵入自动注册**：`src/core/module-registry.ts` 通过 `import.meta.glob('../modules/*/manifest.ts', { eager: true })` 自动加载全部模块并渲染到导航工作台。新增工具时**不得修改**主导航页或路由中心代码。

---

## 3. IPC 命令与状态存储命名规范

- **Tauri Command 命名**：统一采用 `<module_snake>_<action>` 格式（例如 `json_format`、`json_query_path`、`json_diff`），避免不同模块间命令名冲突。
- **统一响应风格**：所有 Command 返回明确的结构化结果（包含 `ok` 状态、业务输出字段及结构化 `error` 对象），禁止将裸 Rust `panic` 或未包装的字符串异常直接抛给前端。
- **配置持久化隔离**：模块用户偏好（如缩进大小、默认模式）统一通过壳层提供的 Storage API 读写，Key 必须以 `mtools:prefs:<tool-id>` 为命名空间，防止状态串扰。
