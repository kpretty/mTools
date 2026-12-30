# BUG-002 首页模块卡片无障碍激活命中收藏星标

| 字段 | 内容 |
| --- | --- |
| 优先级 | P2（中） |
| 类型 | 无障碍（ARIA / VoiceOver） |
| 模块 | `shell` / `HomeDashboard` |
| 状态 | Fixed |
| 回归验证 | 2026-12-30 通过（见 [回归报告](../qa/regression-2026-12-30.md)） |
| 发现日期 | 2026-12-30 |
| 发现版本 | mTools v0.1.0（Tauri debug，`pnpm tauri dev`） |
| 环境 | macOS 27.3.0 arm64，WKWebView |

## 问题描述

首页功能卡片使用 `div[role="button"]` 并在内部嵌套收藏星标 `<button>`。无障碍树中只暴露一个 `AXButton`，名称为「收藏置顶 JSON 格式化与筛选 …」；通过辅助功能激活（AXPress，即 VoiceOver 的激活方式）时，触发的是内层星标的收藏逻辑，而不是打开工具。星标按钮本身也未作为独立元素暴露。

## 复现步骤

1. 回到首页，确认「常用收藏 (0)」。
2. 通过辅助功能 AXPress 激活「JSON 格式化与筛选」卡片。
3. 观察计数与页面状态。

## 实际结果

- 「常用收藏 (0)」变为「常用收藏 (1)」，「收藏置顶」变为「取消收藏」，页面仍停留在首页，工具未打开。
- 再次激活同一卡片则取消收藏（计数回到 0）。
- 无障碍树中每个卡片只有一个 `AXButton`，无法单独聚焦/激活星标。

## 期望结果

- 激活卡片应打开对应工具；星标应作为独立可聚焦按钮，带明确名称（「收藏置顶」/「取消收藏」）。

## 影响

- 屏幕阅读器 / 辅助技术用户无法从首页进入工具；鼠标点击卡片主体正常（源码 `onClick={() => onOpenTool(mod.id)}`），键盘 `Enter/Space` 也正常，仅 AX 激活路径受影响。
- 同时违反 ARIA「交互元素不可嵌套」规范，可能触发浏览器/读屏器行为差异。

## 定位

- 卡片：`div role="button" tabIndex={0}` — [src/shell/HomeDashboard.tsx:226](../../src/shell/HomeDashboard.tsx#L226)（`role="button"` 在 228 行，`onClick` 在 230 行）
- 嵌套星标：`button onClick={(e) => { e.stopPropagation(); onToggleFavorite(mod.id); }}` — [src/shell/HomeDashboard.tsx:255](../../src/shell/HomeDashboard.tsx#L255)（`onToggleFavorite` 在 259–262 行）

## 修复建议

1. 取消卡片容器上的 `role="button"`；改为「主体打开按钮 + 独立星标按钮」的同级结构，例如将标题/描述区域包成 `<button>` 负责 `onOpenTool`，星标为兄弟节点。
2. 若需保留整卡点击，可在卡片容器上仅处理指针点击（`onClick` 判断 `e.target === e.currentTarget`），而把语义化按钮放在独立的打开按钮上，避免 `button` 嵌套 `button`。
3. 星标已有 `title` / `aria-label`，改为独立元素后可被读屏器正确识别。

## 验收标准

- [ ] 无障碍树中卡片区域包含两个独立可操作元素：「打开 <工具名>」与「收藏/取消收藏」。
- [ ] VoiceOver 激活「打开」进入工具；激活星标只切换收藏，不打开工具。
- [ ] 鼠标点击卡片主体仍可打开工具，点击星标仍只切换收藏（不冒泡）。
