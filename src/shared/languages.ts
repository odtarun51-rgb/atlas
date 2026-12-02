import type { LanguageId } from "./types";

export const languageExtensions: Record<string, LanguageId> = {
  ".py": "python",
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
};

export function languageForPath(path: string): LanguageId | null {
  if (path.endsWith(".d.ts")) return null;
  const dot = path.lastIndexOf(".");
  if (dot < 0) return null;
  return languageExtensions[path.slice(dot).toLowerCase()] ?? null;
}
