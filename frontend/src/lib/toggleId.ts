export const toggleId = (ids: readonly string[] = [], id: string): string[] =>
  ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
