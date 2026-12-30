import type { ToolModuleManifest } from "@/core/types";

const manifest: ToolModuleManifest = {
  id: "json-diff",
  name: "JSON 智能对比",
  category: "json",
  description: "类 Git Diff 高亮对比，默认不严格模式忽略 Key 顺序，支持严格模式切换",
  icon: "git-compare",
  keywords: [
    "json",
    "diff",
    "compare",
    "git",
    "strict",
    "order",
    "对比",
    "差异",
    "严格模式",
    "不严格",
  ],
  order: 2,
  component: () => import("./index"),
};

export default manifest;
