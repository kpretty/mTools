import { Braces, Clock, Code2, Database, GitCompareArrows, Hash, Sparkles, Terminal } from "lucide-react";
import type { ToolIconName } from "@/core/types";

interface ToolIconProps {
  name: ToolIconName;
  size?: number;
  className?: string;
}

export function ToolIcon({ name, size = 20, className }: ToolIconProps) {
  switch (name) {
    case "braces":
      return <Braces size={size} className={className} strokeWidth={1.9} />;
    case "git-compare":
      return <GitCompareArrows size={size} className={className} strokeWidth={1.9} />;
    case "clock":
      return <Clock size={size} className={className} strokeWidth={1.9} />;
    case "database":
      return <Database size={size} className={className} strokeWidth={1.9} />;
    case "hash":
      return <Hash size={size} className={className} strokeWidth={1.9} />;
    case "code":
      return <Code2 size={size} className={className} strokeWidth={1.9} />;
    case "terminal":
      return <Terminal size={size} className={className} strokeWidth={1.9} />;
    case "sparkles":
    default:
      return <Sparkles size={size} className={className} strokeWidth={1.9} />;
  }
}
