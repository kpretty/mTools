import type React from "react";

export type ToolCategoryId = "json" | "sql" | "encoding" | "text" | "time" | "other";

export type ToolIconName =
  | "braces"
  | "git-compare"
  | "clock"
  | "database"
  | "hash"
  | "code"
  | "sparkles"
  | "terminal";

export interface ToolModuleManifest {
  id: string;
  name: string;
  category: ToolCategoryId;
  description: string;
  icon: ToolIconName;
  keywords: string[];
  order?: number;
  component: () => Promise<{ default: React.ComponentType }>;
}

export interface CategoryDefinition {
  id: ToolCategoryId;
  label: string;
  order: number;
}

export const CATEGORY_DEFINITIONS: Record<ToolCategoryId, CategoryDefinition> = {
  json: { id: "json", label: "JSON 工具", order: 1 },
  sql: { id: "sql", label: "SQL 工具", order: 2 },
  encoding: { id: "encoding", label: "编码解码", order: 3 },
  text: { id: "text", label: "文本处理", order: 4 },
  time: { id: "time", label: "时间转换", order: 5 },
  other: { id: "other", label: "其他工具", order: 99 },
};
