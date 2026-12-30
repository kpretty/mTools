# BUG-005 压缩模式下切换缩进无即时效果

| 字段 | 内容 |
| --- | --- |
| 优先级 | P3（一般） |
| 类型 | 体验问题 / 行为不一致 |
| 模块 | `json-formatter`（JSON 格式化与筛选） |
| 状态 | Fixed |
| 回归验证 | 2026-12-30 通过（见 [回归报告](../qa/regression-2026-12-30.md)） |
| 发现日期 | 2026-12-30 |
| 发现版本 | mTools v0.1.0（Tauri debug，`pnpm tauri dev`） |

## 问题描述

点击「压缩」进入 `minify` 模式后，再切换缩进（2 空格 / 4 空格 / Tab），输出仍保持单行紧凑 JSON，没有任何变化；必须再点击「格式化」才按新缩进重排。与 PRD §4.1.1「缩进配置：切换后立即重排输出」不完全一致。

## 复现步骤

1. 打开「JSON 格式化与筛选」，输入 `{"b":2,"a":{"d":4,"c":3}}`。
2. 点击「压缩」→ 输出 `{"b":2,"a":{"d":4,"c":3}}`（单行）。
3. 点击「4 空格」。
4. 观察输出。

## 实际结果

- 输出仍为 `{"b":2,"a":{"d":4,"c":3}}`，缩进选择器高亮为「4 空格」，但无任何视觉/内容反馈。
- 再点击「格式化」后输出才变为 4 空格多行格式。

## 期望结果

- 切换缩进时立即按新缩进重排当前 JSON（自动切回 pretty 模式），或在压缩模式下禁用/置灰缩进控件并给出提示。

## 定位

- 缩进按钮触发 `updatePrefs({ indent: opt.id })`：[json-formatter/index.tsx:333](../../src/modules/json-formatter/index.tsx#L333)
- 响应式格式化复用当前 `mode`（此时为 `minify`）：[json-formatter/index.tsx:142](../../src/modules/json-formatter/index.tsx#L142)
- 压缩按钮设置 `mode="minify"`：[json-formatter/index.tsx:244](../../src/modules/json-formatter/index.tsx#L244)

## 修复建议

- 点击缩进选项时，若当前 `mode === "minify"`，同时执行 `setMode("pretty")`（并立即 `runFormat(input, { mode: "pretty", indent: nextIndent, syncInput: false })`），使输出立即按新缩进重排。
- 或保留 minify 模式但禁用缩进按钮并 tooltip 说明「压缩模式下不适用缩进」。

## 验收标准

- [ ] 压缩状态下点击任意缩进选项，输出立即变为对应缩进的多行 JSON。
- [ ] 缩进选择持久化到 `mtools:prefs:json-formatter` 且与输出一致。
