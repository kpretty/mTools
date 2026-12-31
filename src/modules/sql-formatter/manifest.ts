import type { ToolModuleManifest } from "@/core/types";

const manifest: ToolModuleManifest = {
  id: "sql-formatter",
  name: "SQL 美化",
  category: "sql",
  description:
    "通用 SQL 格式化与美化，支持 Spark/Hive/Impala 方言、模板扩展、语法校验与子查询折叠",
  icon: "database",
  keywords: [
    "sql",
    "format",
    "beautify",
    "spark",
    "hive",
    "impala",
    "格式化",
    "美化",
    "语法检查",
    "压缩",
    "子查询",
  ],
  order: 1,
  component: () => import("./index"),
};

export default manifest;
