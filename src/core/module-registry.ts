import {
  CATEGORY_DEFINITIONS,
  type CategoryDefinition,
  type ToolCategoryId,
  type ToolModuleManifest,
} from "./types";

interface ManifestModuleExport {
  default: ToolModuleManifest;
}

/**
 * Automatic zero-coupling module discovery via Vite `import.meta.glob`.
 * Adding a new directory under `src/modules/<tool-id>/manifest.ts` automatically
 * registers its navigation card, category entry, search index, and lazy route
 * without touching the shell or any other tool module.
 */
const discoveredManifests = import.meta.glob<ManifestModuleExport>(
  "../modules/*/manifest.ts",
  { eager: true },
);

const modules: ToolModuleManifest[] = Object.values(discoveredManifests)
  .map((mod) => mod.default)
  .filter((manifest): manifest is ToolModuleManifest => Boolean(manifest?.id))
  .sort((a, b) => {
    const catA = CATEGORY_DEFINITIONS[a.category]?.order ?? 99;
    const catB = CATEGORY_DEFINITIONS[b.category]?.order ?? 99;
    if (catA !== catB) return catA - catB;
    const orderA = a.order ?? 100;
    const orderB = b.order ?? 100;
    if (orderA !== orderB) return orderA - orderB;
    return a.name.localeCompare(b.name, "zh-CN");
  });

const moduleById = new Map<string, ToolModuleManifest>(
  modules.map((m) => [m.id, m]),
);

export function getAllToolModules(): readonly ToolModuleManifest[] {
  return modules;
}

export function getToolModuleById(id: string): ToolModuleManifest | undefined {
  return moduleById.get(id);
}

export function getActiveCategories(): CategoryDefinition[] {
  const seen = new Set<ToolCategoryId>();
  for (const m of modules) {
    seen.add(m.category);
  }
  return Array.from(seen)
    .map((id) => CATEGORY_DEFINITIONS[id] ?? { id, label: id, order: 99 })
    .sort((a, b) => a.order - b.order);
}

export function searchToolModules(query: string): ToolModuleManifest[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...modules];

  const terms = q.split(/\s+/).filter(Boolean);
  return modules.filter((mod) => {
    const haystack = [
      mod.id,
      mod.name,
      mod.description,
      CATEGORY_DEFINITIONS[mod.category]?.label ?? mod.category,
      ...mod.keywords,
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}
