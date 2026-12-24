// The bible is prose. Only copy names from recognisable labels and lists, never the description after a name.
export function bibleNames(bible: string): string[] {
  const names = new Map<string, string>();
  let inCast = false;
  for (const raw of bible.split(/\r?\n/)) {
    const line = raw.trim().replace(/^\*\s+/, "- ").replace(/[*_]/g, "");
    const label = line.replace(/^#{1,6}\s+/, "");
    const section = /^(?:characters?|cast|main characters)(?:\s*:\s*(.*))?$/i.exec(label);
    if (section) inCast = true;
    else if (line.startsWith("#")) inCast = false;
    const entry = section ? section[1] ?? "" : label.replace(/^(?:[-+•]|\d+\.)\s+/, "");
    const parts = entry.split(/\s*[:–—]\s*|\s+-\s+/);
    if (parts.length === 1 && !inCast && label === entry && !line.startsWith("#")) continue;
    for (const candidate of (parts[0] ?? "").split(",")) {
      const name = candidate.trim();
      if (/^(setting|location|plot|world|lore|timeline|summary|rules|style|notes|relationships)$/i.test(name)) {
        inCast = false;
        continue;
      }
      if (/^[\p{L}][\p{L}\p{M}'’-]*(?:\s+[\p{L}'’-]+){0,3}$/u.test(name) && name.length <= 100) {
        names.set(name.toLowerCase(), name);
      }
    }
  }
  return [...names.values()];
}
