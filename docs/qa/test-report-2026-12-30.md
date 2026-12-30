# mTools v0.1.0 功能测试报告

| 项 | 内容 |
| --- | --- |
| 测试日期 | 2026-12-30 |
| 被测对象 | mTools（`mtools-app` v0.1.0，Tauri v2 + React + Rust） |
| 构建形态 | debug 构建，`pnpm tauri dev` 运行（前端由 `localhost:1420` 的 Vite 提供） |
| 测试平台 | macOS 27.3.0 arm64，WKWebView |
| Bug 单目录 | [docs/bugs/](../bugs/README.md) |
| 回归结果 | [docs/qa/regression-2026-12-30.md](./regression-2026-12-30.md)（2026-12-30：14 / 14 通过，状态 Fixed） |
| 测试范围 | 主壳层（导航 / 全局搜索 / 收藏 / 主题 / 标签页 / 状态保持）、JSON 格式化与筛选（含 JSONPath）、JSON 智能对比（严格 / 不严格、视图、折叠、非法 JSON 降级） |

## 1. 结论摘要

核心功能整体可用，PRD 的主流验收场景（自动格式化、64 位整数、JSONPath 各类语法、非严格 / 严格 Diff、非法 JSON 降级、折叠与差异跳转）均通过。共登记 **14 个 Bug 单**（均已修复并于 2026-12-30 回归通过，状态 Fixed）：

- **P2（4 个）**：
  - [BUG-001](../bugs/BUG-001-jsonpath-smart-quotes.md) JSONPath 输入框智能引号替换导致合法表达式解析失败
  - [BUG-002](../bugs/BUG-002-home-card-nested-button-a11y.md) 首页模块卡片无障碍激活命中收藏星标
  - [BUG-003](../bugs/BUG-003-tab-nested-close-button-a11y.md) 顶部标签页无障碍激活命中关闭按钮
  - [BUG-004](../bugs/BUG-004-diff-autocompare-toggle-ineffective.md) 「粘贴后自动触发对比」开关无效
- **P3（10 个）**：BUG-005 ~ BUG-014，详见 [Bug 单索引](../bugs/README.md)。

未发现崩溃、白屏或用户输入被清空的数据丢失问题。

## 2. 模块测试结果

### 2.1 主壳层（首页 / 搜索 / 收藏 / 主题 / 标签页）

| 测试项 | 结果 | 实测证据 |
| --- | --- | --- |
| 首页模块卡片与分类计数 | ✅ 通过 | 全部(2)、JSON 工具(2) 正常；点击「常用收藏」显示空态 |
| 全局搜索（按钮打开面板） | ✅ 通过 | `jsonpath` → 仅 JSON 格式化与筛选；`对比` → JSON 智能对比；`zzz` → 「未找到匹配 “zzz” 的工具模块」 |
| 收藏切换与分组置顶 | ✅ 通过 | 收藏后「常用收藏 (1)」并生成「常用收藏」分组；取消后恢复 (0) |
| 主题切换（深 / 浅 / 跟随系统） | ✅ 通过（持久化） | 点击后 `mtools:shell:theme` 依次写入 `"dark"→"light"→"auto"`（磁盘异步落盘，读取有一拍延迟） |
| 多标签 / 状态保持 | ✅ 通过 | 两个工具均打开后切换，各自输入内容、选项保持不变；回首页再打开输入仍在；无重复标签 |
| 标签关闭 / 返回首页 | ✅ 通过（AX 激活路径异常见 BUG-003） | 关闭后回到首页，标签列表清空 |
| 视觉 / 毛玻璃 / 主题配色 | ⚠️ 未验证 | 当前环境无法截取该透明窗口画面（见第 6 节） |

### 2.2 JSON 格式化与筛选

| 测试项 | 结果 | 实测证据 |
| --- | --- | --- |
| 示例载入 + 自动格式化 | ✅ 通过 | 输出与输入均为格式化 JSON，`1234567890123456789`、`1844674407370955161`、`9007199254740993` 完整保留 |
| 缩进 2 空格 / 4 空格 / Tab | ✅ 通过 | 输出分别为 2 空格、4 空格、`\t` 缩进（压缩模式下切换缩进问题见 BUG-005） |
| 压缩（Minify） | ✅ 通过 | `{"b":2,"a":{"d":4,"c":3},"arr":[{"z":1,"y":2}]}` → 单行紧凑 JSON |
| 按 Key 排序（递归含数组内对象） | ✅ 通过 | `a` → `arr[0].y/z` → `b` 递归排序正确 |
| 反转义 | ✅ 通过 | 带引号转义串、裸转义非法串（`{\"a\":1,...}`）、双层转义均正确还原为格式化对象 |
| 粘贴自动格式化 开 / 关 | ✅ 通过 | **开**：系统菜单真实粘贴后输入被重写为美化 JSON；**关**：粘贴后输入保持紧凑原文（输出仍实时美化） |
| 64 位整数边界 | ✅ 通过 | `maxU64 18446744073709551615`、`minI64 -9223372036854775808` 等精确无损（超 64 位见 BUG-006） |
| 根级原始值 / Unicode / 转义 | ✅ 通过 | `123`、`"hello"`、`null`、`{"emoji":"🚀你好"...}` 输出正确 |
| 非法 JSON 诊断 | ✅ 通过 | `{\n "a": 1,\n "b": \n}`：输入未被清空、输出清空、界面下移 47px（错误提示条出现；行列号逻辑由 Rust 单测验证第 4 行第 1 列） |
| 清空 / 空状态 | ✅ 通过 | 复制、清空按钮自动禁用；清空后恢复占位提示 |
| JSONPath：通配 / 递归 / 过滤 / 负索引 / 切片 / 联合 | ✅ 通过 | `$.store.book[*].author`→3；`$..price`→6；`$.items[?(@.count > 1)]`→2；`$..id` 三个长整数精确；`[-1]`、`[0:2]`、`[0,2]` 均正确 |
| JSONPath 无匹配 / 非法表达式 | ✅ 通过 | 无匹配输出 `[]`；`$[` 等非法时出现内联错误框（输出面板下移 37px），输出回退为完整格式化 JSON，不崩溃、不残留旧筛选结果 |
| 单条解包开关 | ✅ 通过 | 1 条命中：关 → `["Martin Kleppmann"]`；开 → `"Martin Kleppmann"` |
| 语法速查浮层 | ✅ 通过 | 8 条示例完整；输入为空时点击 `$..price` 自动载入示例并筛选出 6 个价格（关闭交互见 BUG-014） |
| 复制结果 | ✅ 通过 | 点击后 `pbpaste` 得到当前筛选结果 `[\n  "Martin Kleppmann"\n]` |
| JSONPath 引号输入 | ❌ 失败 | 含方括号键的表达式引号被替换为弯引号，详见 [BUG-001](../bugs/BUG-001-jsonpath-smart-quotes.md) |

### 2.3 JSON 智能对比

| 测试项 | 结果 | 实测证据 |
| --- | --- | --- |
| 不严格模式：嵌套 Key 乱序 | ✅ 通过 | `{"a":1,"b":{"d":4,"c":3}}` vs `{"b":{"c":3,"d":4},"a":1}` → 无差异（`0 / 0`） |
| 不严格模式：数组内对象 Key 乱序 | ✅ 通过 | `[{"b":2,"a":1}]` vs `[{"a":1,"b":2}]` → `0 / 0` |
| 不严格模式：数组元素顺序敏感 | ✅ 通过 | `[1,2]` vs `[2,1]` → 有差异 `1 / 1` |
| 严格模式：Key 顺序差异 | ✅ 通过 | `{"a":1,"b":2}` vs `{"b":2,"a":1}` → 报差异 `1 / 1` |
| 严格模式默认忽略纯空白差异 | ✅ 通过 | `{"a":1}` vs 换行缩进版 → `0 / 0` |
| 「纯文本逐字比对空白」选项 | ✅ 通过 | 选项 0→1 后同一组空白差异 → `1 / 1`；恢复 0 → `0 / 0` |
| 「忽略数组元素顺序」选项 | ✅ 通过 | 开启后 `[1,2]` vs `[2,1]` → `0 / 0`；关闭 → `1 / 1` |
| 各自格式化 | ✅ 通过 | 左右自动美化为 2 空格缩进，保留原 Key 顺序与长整数 |
| 左右互换 | ✅ 通过 | 左右输入内容正确交换 |
| 并排 / 行内视图 | ✅ 通过 | 并排逐行左右渲染；行内合并渲染结构不同且无报错 |
| 未变更区块折叠 / 展开 | ✅ 通过 | 构造 6 键对象仅改首键：出现「展开未变更的 3 行」按钮；点击后展开完整 8 行；「仅看差异 / 展开全部」切换可重新折叠 / 全部展开 |
| 差异跳转 | ✅ 通过 | 示例 3 处差异：`1/3 → 2/3 → 3/3 → 1/3` 循环；上一处反向回绕 `3/3` |
| 64 位整数 / 类型变化 / 嵌套新增 / 数组追加 | ✅ 通过 | ID 末位 `...789` vs `...788` 精确展示；`1`→`"1"`、嵌套新增 `c:2`、`[1,2,3]`→`[1,2,3,4]` 均正确渲染 |
| 非法 JSON（左 / 右 / 双侧） | ✅ 通过 | 对应侧报错并出现「降级为纯文本 Git Diff」按钮；点击后计数 `0/0→1/1` 正常出对比；再编辑任一侧后自动退出降级重新校验 |
| 清空全部 | ✅ 通过 | 两侧恢复占位提示、结果清空 |
| 「粘贴后自动触发对比」开关 | ❌ 失败 | 关闭后仍自动对比，详见 [BUG-004](../bugs/BUG-004-diff-autocompare-toggle-ineffective.md) |
| Rust 单元测试 | ✅ 通过 | `cargo test --workspace` 全部通过（0 failed） |

## 3. Bug 单列表

| 编号 | 优先级 | 模块 | 标题 | 状态 |
| --- | --- | --- | --- | --- |
| [BUG-001](../bugs/BUG-001-jsonpath-smart-quotes.md) | P2 | json-formatter | JSONPath 输入框智能引号替换导致合法表达式解析失败 | Fixed |
| [BUG-002](../bugs/BUG-002-home-card-nested-button-a11y.md) | P2 | shell | 首页模块卡片无障碍激活命中收藏星标 | Fixed |
| [BUG-003](../bugs/BUG-003-tab-nested-close-button-a11y.md) | P2 | shell | 顶部标签页无障碍激活命中关闭按钮 | Fixed |
| [BUG-004](../bugs/BUG-004-diff-autocompare-toggle-ineffective.md) | P2 | json-diff | 「粘贴后自动触发对比」开关无效 | Fixed |
| [BUG-005](../bugs/BUG-005-indent-switch-while-minified.md) | P3 | json-formatter | 压缩模式下切换缩进无即时效果 | Fixed |
| [BUG-006](../bugs/BUG-006-beyond-64bit-number-precision.md) | P3 | tool-json-format | 超出 64 位范围的高精度数字静默丢精度 | Fixed |
| [BUG-007](../bugs/BUG-007-diff-single-side-error-banner.md) | P3 | json-diff | 仅填写一侧 JSON 时立即报红错误 | Fixed |
| [BUG-008](../bugs/BUG-008-diff-stats-not-in-a11y-tree.md) | P3 | json-diff | 对比结果统计与状态文本未暴露到无障碍树 | Fixed |
| [BUG-009](../bugs/BUG-009-toggle-buttons-missing-aria-state.md) | P3 | 全局 | 状态类按钮缺少 aria-pressed / aria-checked | Fixed |
| [BUG-010](../bugs/BUG-010-jsonpath-input-missing-label.md) | P3 | json-formatter | JSONPath 输入框缺少可访问名称 | Fixed |
| [BUG-011](../bugs/BUG-011-error-banner-missing-aria-live.md) | P3 | json-formatter / json-diff | 错误提示缺少 role="alert" / aria-live | Fixed |
| [BUG-012](../bugs/BUG-012-copy-result-shortcut-missing-in-diff.md) | P3 | json-diff | ⌘⇧C 复制结果快捷键在对比模块未实现 | Fixed |
| [BUG-013](../bugs/BUG-013-diff-f7-listener-not-scoped.md) | P3 | json-diff | F7 / ⇧F7 监听未限定激活模块 | Fixed |
| [BUG-014](../bugs/BUG-014-jsonpath-cheatsheet-outside-close.md) | P3 | json-formatter | JSONPath 语法速查浮层不支持点击空白 / Esc 关闭 | Fixed |

## 4. 主要测试证据摘录

- JSONPath 实测：`$.store.book[*].author` → 3 项；`$..price` → `[8.95,14.5,6.5,199,12,89]`；`$.items[?(@.count > 1)]` → 2 项；`$.store.book[?(@.price < 10 && @.active == true)].title` → 1 项；`$.store.book[-1].author` → `["Jim Blandy"]`；`$..id` → `[1234567890123456789, 1844674407370955161, 9007199254740993]`。
- Diff 实测：不严格乱序 `0/0`；严格乱序 `1/1`；严格空白差异默认 `0/0`，勾选逐字比对后 `1/1`；开启忽略数组顺序后 `[1,2]` vs `[2,1]` 为 `0/0`；折叠按钮「展开未变更的 3 行」点击后完整展开 8 行。
- 粘贴实测（真实系统菜单 `Edit → Paste`）：
  - 开启自动格式化 → 输入被重写为美化 JSON（含 19 位 ID）；
  - 关闭 → 输入保持 `{"gamma":2,"arr":[4,5],"id":18446744073709551615}`。
- 偏好持久化：`~/Library/WebKit/mtools-app/.../LocalStorage/localstorage.sqlite3` 中可见 `mtools:shell:theme`、`mtools:shell:favorites`、`mtools:prefs:json-formatter`、`mtools:prefs:json-diff`，键名符合 PRD 的命名空间隔离要求。
- `cargo test --workspace`：全部通过，0 failed。

## 5. 优化建议（除 Bug 单外的产品建议）

1. **JSON 对比「复制结果」与差异导出**：配合 BUG-012，建议提供「复制 unified diff 文本 / 复制差异摘要 / 导出 .patch」能力，便于把对比结果贴到工单或聊天工具。
2. **粘贴自动格式化关闭时的视觉区分**：关闭后输入保持原样但输出仍实时美化，建议在右侧面板标题旁加「实时预览（未改写输入）」小标签，减少「手动编辑模式」与右侧自动更新之间的理解偏差。
3. **JSONPath 语法速查浮层**：与 json-diff「选项」浮层统一为可点击外部关闭、Esc 关闭的 Popover 组件（见 BUG-014）。
4. **大文本与性能验收**：补充 1MB / 10MB JSON 的格式化、对比、JSONPath 性能基准与虚拟滚动验证（当前为 debug 构建，未测）。
5. **测试自动化**：把本次手工验证的关键路径沉淀为前端 E2E 用例（格式化选项、JSONPath 11 类表达式、Diff 严格/非严格、非法降级、折叠计数），并在 CI 中运行 `cargo test --workspace`。
6. **错误可诊断性**：非法 JSON 错误信息中同时给出解析器原始信息与修复建议（如尾逗号、单引号、缺少引号），并在错误行高亮处加 tooltip。

## 6. 测试限制与未覆盖项

1. **无法截图**：本环境截取该透明毛玻璃窗口失败（`native capture returned no usable pixel-to-pointer rectangle`），毛玻璃 / Liquid Glass 观感、深浅色实际配色、语法高亮颜色、Diff 红绿背景与行内 `<mark>`、滚动定位动画等**只能依据 DOM / 源码与布局位移间接验证**，建议人工目检一次。
2. **键盘快捷键未能真实按键**：本环境无法对 `mtools-app` 注入键盘事件（应用 `bundle_id` 为空导致 CUA 键盘解析失败），`⌘K`、`⌘W`、`⌘⇧C`、`F7/⇧F7`、`Esc/↑/↓/Enter` 的键盘路径未实测；已用等效按钮完成功能验证，BUG-012 / BUG-013 / BUG-014 来自源码审查，需实机键盘复核。
3. **性能指标未测**：PRD 的 1MB 格式化 <100ms、1MB 对比 <200ms、10MB 不卡死、冷启动 <1.5s 未做基准测试；且当前为 debug/dev 构建，不代表 release 性能。
4. **跨平台 / 离线**：仅在 macOS 当前运行实例验证；未验证 Windows / Linux 降级表现与实际网络请求；前端由本地 Vite dev server 提供，生产打包后的 CSP 行为未测。

## 7. 测试后环境恢复

- 两个工具标签页已关闭并回到首页；
- 偏好设置已还原为测试前的持久化值：`theme="auto"`、`favorites=[]`、`json-formatter.autoFormatOnPaste=false`、diff 全部默认值、缩进 `space2`；
- 系统剪贴板保留为测试用 JSON `{"gamma":2,"arr":[4,5],"id":18446744073709551615}`。
