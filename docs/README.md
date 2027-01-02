# mTools 需求与技术文档总索引

本项目遵循**“文档与代码模块同构”**的组织标准：将低频变更的**平台基座规范**与高频扩展的**独立功能模块需求**彻底分离，确保多团队并行研发时职责清晰、互不冲突。

---

## 1. 文档目录结构

```text
docs/
├── README.md                     # 本文件：文档规范、总索引与模块状态表
├── platform/                     # 【平台基座规范】所有开发团队必读
│   ├── architecture.md           # 技术选型、Rust/前端零耦合模块化契约与 IPC 规范
│   ├── design-system.md          # Apple 透明毛玻璃视觉规范与导航工作台交互
│   ├── nfr.md                    # 通用性能、数值精度、隐私安全、快捷键与跨平台标准
│   └── settings.md               # Shell 级全局设置需求（字体大小 / 字体样式 / 本机字体枚举）
└── modules/                      # 【独立功能模块需求】1 个工具 = 1 份独立文档
    ├── _template.md              # 新增功能模块的标准 PRD 模板
    ├── json-formatter.md         # JSON 格式化与 JSONPath 筛选
    ├── json-diff.md              # JSON 智能对比（严格 / 不严格模式）
    ├── timestamp-converter.md    # 时间戳与日期双向转换（时区 / 批量）
    ├── sql-formatter.md          # SQL 格式化与美化（模板 / 语法检查 / 折叠）
    └── md5.md                    # MD5 计算与 MD5(MD5) 二次摘要
```

---

## 2. 平台基座规范（所有团队共用）

| 文档 | 适用对象 | 核心内容 |
| :--- | :--- | :--- |
| [架构与模块化契约](./platform/architecture.md) | 后端 / 前端 | Tauri v2 + Cargo Workspace 架构、`ToolModule` Trait、前端自动注册与状态隔离 |
| [视觉与导航壳层规范](./platform/design-system.md) | 前端 / UI | Apple 透明毛玻璃（Liquid Glass）层级材质、浅深色适配、导航首页与多标签交互 |
| [非功能性与质量基线](./platform/nfr.md) | 全员 / QA | 性能指标、64 位整数无损规范、纯本地隐私策略、快捷键与跨平台兜底 |
| [全局设置（字体大小 / 字体样式）](./platform/settings.md) | 后端 / 前端 | 顶栏设置入口、设置面板、全局基准字号派生体系、本机字体枚举与偏好持久化 |

---

## 3. 功能模块需求清单

| `tool-id` | 功能名称 | 所属分类 | 目标版本 | 状态 | 需求文档 | 后端 Crate | 前端目录 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `json-formatter` | JSON 格式化与筛选 | `json`（JSON 工具） | v0.2 | 已上线 | [json-formatter.md](./modules/json-formatter.md) | `crates/tools/tool-json-format` | `src/modules/json-formatter/` |
| `json-diff` | JSON 智能对比 | `json`（JSON 工具） | v0.1 | 已上线 | [json-diff.md](./modules/json-diff.md) | `crates/tools/tool-json-diff` | `src/modules/json-diff/` |
| `timestamp-converter` | 时间戳转换 | `time`（时间转换） | v0.2 | 已上线 | [timestamp-converter.md](./modules/timestamp-converter.md) | `crates/tools/tool-timestamp-converter` | `src/modules/timestamp-converter/` |
| `sql-formatter` | SQL 美化 | `sql`（SQL 工具） | v0.2 | 已上线 | [sql-formatter.md](./modules/sql-formatter.md) | `crates/tools/tool-sql-formatter` | `src/modules/sql-formatter/` |
| `md5` | MD5 计算 | `encoding`（编码 / 哈希） | v0.3 | 已上线 | [md5.md](./modules/md5.md) | `crates/tools/tool-md5` | `src/modules/md5/` |

> **状态流转约定**：`规划中` → `待开发` → `开发中` → `测试中` → `已上线`

---

## 4. 新增功能文档标准流程

任何团队规划或新增功能模块时，须遵守以下规范：

1. **命名对齐**：确定全局唯一的 `kebab-case` 格式 `tool-id`（如 `jwt-decoder`、`timestamp-converter`），文档名、后端 Crate（`tool-<tool-id>`）与前端目录（`src/modules/<tool-id>/`）必须保持一致。
2. **基于模板编写**：复制 [modules/_template.md](./modules/_template.md) 为 `docs/modules/<tool-id>.md`，完整填写元数据、交互流程、核心业务规则、IPC 接口契约、异常降级策略与 QA 验收用例。
3. **登记总索引**：在本文件第 3 节「功能模块需求清单」中新增一行并维护状态。
4. **最小上下文交付**：研发团队认领模块后，仅需依据 `docs/platform/` 基座规范与对应的单个 `docs/modules/<tool-id>.md` 即可独立完成开发与自测，禁止修改其他模块的文档或代码。
