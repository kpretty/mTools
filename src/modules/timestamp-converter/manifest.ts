import type { ToolModuleManifest } from "@/core/types";

const manifest: ToolModuleManifest = {
  id: "timestamp-converter",
  name: "时间戳转换",
  category: "time",
  description: "时间戳与日期双向互转，支持自动识别单位、时区搜索与批量转换",
  icon: "clock",
  keywords: [
    "timestamp",
    "time",
    "date",
    "unix",
    "timezone",
    "时间戳",
    "日期",
    "时区",
    "批量",
  ],
  order: 1,
  component: () => import("./index"),
};

export default manifest;
