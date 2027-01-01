import { useEffect, useState } from "react";

export function useGallerySearch() {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === "") {
      setQuery("");
      return;
    }
    const timer = window.setTimeout(() => setQuery(trimmed), 180);
    return () => window.clearTimeout(timer);
  }, [search]);

  return { search, query, setSearch };
}
