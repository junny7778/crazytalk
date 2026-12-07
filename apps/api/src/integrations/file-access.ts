const FILE_URL_RE = /\/api\/files\/([a-zA-Z0-9_-]+)/g;

export function extractFileIds(value: unknown, ids: Set<string>): void {
  if (typeof value === "string") {
    if (!value.includes("/api/files/")) return;
    FILE_URL_RE.lastIndex = 0;
    for (const match of value.matchAll(FILE_URL_RE)) {
      if (match[1]) ids.add(match[1]);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) extractFileIds(item, ids);
    return;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) extractFileIds(item, ids);
  }
}
