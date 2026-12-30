import type { ToolModuleManifest } from "@/core/types";

const manifest: ToolModuleManifest = {
  id: "json-formatter",
  name: "JSON 格式化与筛选",
  category: "json",
  description: "粘贴自动美化校验、压缩反转义，内置 JSONPath 智能补全筛选",
  icon: "braces",
  keywords: [
    "json",
    "format",
    "pretty",
    "minify",
    "unescape",
    "jsonpath",
    "query",
    "filter",
    "autocomplete",
    "格式化",
    "压缩",
    "反转义",
    "筛选",
    "补全",
  ],
  order: 1,
  component: () => import("./index"),
};

export default manifest;
