import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { api } from "../api";
import { toGalleryItem, type ChatMediaItem, type MediaFilter, type MediaSort } from "../lib/chatMedia";
import { chatKey, chatsKey } from "./useChats";

export const mediaLibraryKey = ["media-library"] as const;
const PAGE_SIZE = 60;
const watched: unknown[] = [chatKey("")[0], chatsKey[0]];

export function useMediaLibraryInvalidation() {
  const qc = useQueryClient();

  useEffect(
    () =>
      qc.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "success") return;
        if (watched.includes(event.query.queryKey[0])) void qc.invalidateQueries({ queryKey: mediaLibraryKey });
      }),
    [qc],
  );
}

export function useMediaLibrary(open: boolean, kind: MediaFilter, sort: MediaSort, query: string) {
  const result = useInfiniteQuery({
    queryKey: [...mediaLibraryKey, kind, sort, query] as const,
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.listMedia({
        kind,
        sort,
        q: query,
        limit: PAGE_SIZE,
        offset: pageParam,
      }),
    getNextPageParam: (lastPage, allPages) => {
      if (!lastPage.has_more) return undefined;
      return allPages.reduce((sum, page) => sum + page.items.length, 0);
    },
    enabled: open,
  });

  const pages = result.data?.pages;
  const firstPage = pages?.[0];
  const lastPage = pages?.[pages.length - 1];

  const items: ChatMediaItem[] = useMemo(
    () => (pages ? pages.flatMap((page) => page.items.map(toGalleryItem)) : []),
    [pages],
  );

  return {
    items,
    total: firstPage?.total ?? 0,
    images: firstPage?.images ?? 0,
    videos: firstPage?.videos ?? 0,
    hasMore: Boolean(lastPage?.has_more),
    loadMore: result.fetchNextPage,
    retry: result.refetch,
    isLoading: result.isLoading,
    isFetching: result.isFetching,
    isFetchingNextPage: result.isFetchingNextPage,
    error: result.error,
  };
}
