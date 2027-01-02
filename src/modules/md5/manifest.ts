import type { ToolModuleManifest } from "@/core/types";

const manifest: ToolModuleManifest = {
  id: "md5",
  name: "MD5 计算",
  category: "encoding",
  description: "输入文本实时计算 MD5，支持多种输出格式",
  icon: "hash",
  keywords: [
    "md5",
    "hash",
    "checksum",
    "digest",
    "哈希",
    "摘要",
    "校验",
    "md5加密",
  ],
  order: 1,
  component: () => import("./index"),
};

export default manifest;
