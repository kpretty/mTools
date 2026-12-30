# BUG-011 错误提示缺少 role="alert" / aria-live

| 字段 | 内容 |
| --- | --- |
| 优先级 | P3（一般） |
| 类型 | 无障碍（动态内容播报） |
| 模块 | `json-formatter` / `json-diff` |
| 状态 | Fixed |
| 回归验证 | 2026-12-30 通过（见 [回归报告](../qa/regression-2026-12-30.md)） |
| 发现日期 | 2026-12-30 |
| 发现版本 | mTools v0.1.0（Tauri debug，`pnpm tauri dev`） |

## 问题描述

JSON 语法错误提示条、JSONPath 内联错误、对比模块的错误提示均渲染为普通 `div`，没有 `role="alert"` / `aria-live`，读屏器不会主动播报错误；且部分错误文本未出现在无障碍树中（如格式化语法错误条）。

## 涉及位置

| 模块 | 错误区域 | 文件 |
| --- | --- | --- |
| json-formatter | JSON 语法错误横幅（formatError / runtimeNotice） | [src/modules/json-formatter/index.tsx:423](../../src/modules/json-formatter/index.tsx#L423) – [:451](../../src/modules/json-formatter/index.tsx#L451) |
| json-formatter | JSONPath 内联错误框（queryError） | [src/modules/json-formatter/index.tsx:592](../../src/modules/json-formatter/index.tsx#L592) – [:604](../../src/modules/json-formatter/index.tsx#L604) |
| json-diff | 非法 JSON / 运行错误横幅 + 降级按钮 | [src/modules/json-diff/index.tsx:437](../../src/modules/json-diff/index.tsx#L437) – [:466](../../src/modules/json-diff/index.tsx#L466) |

## 复现步骤

1. 打开「JSON 格式化与筛选」，输入 `{ "a": 1, }`（尾逗号非法）。
2. 观察无障碍树与读屏播报。

## 实际结果

- 错误横幅渲染（布局下移 47px 可证），但节点无 `role="alert"` / `aria-live`，且格式化错误文本未出现在无障碍树中；读屏器不会收到错误通知。
- JSONPath 非法表达式（如 `$[`）同样只渲染普通 div（输出面板下移 37px 可证）。

## 期望结果

- 错误容器具备 `role="alert"`（或 `aria-live="assertive"` / `"polite"`），错误出现与内容变化时读屏器能播报：哪一侧、第几行第几列、错误原因。

## 修复建议

- 为错误横幅与 JSONPath 内联错误增加 `role="alert"`。
- 将错误消息拼成完整可读文本（如「JSON 语法错误（第 4 行，第 1 列）：expected value at line 4 column 1」），避免嵌套 `<strong>`/`<span>` 被 WebKit 无障碍树拆分丢弃。
- 对比模块的双侧错误也使用同一模式，并保证 `side`（左/右/双侧）朗读清晰。

## 验收标准

- [ ] 非法 JSON / 非法 JSONPath 出现时 VoiceOver 自动播报错误摘要，无障碍树可读取完整错误文本。
- [ ] 错误修复后提示消失，不影响正常操作。
