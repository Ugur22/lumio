import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { visualsKey } from "./useChats";

export function useVisuals(id: string | null, enabled: boolean) {
  return useQuery({
    queryKey: visualsKey(id ?? ""),
    queryFn: () => api.getVisuals(id!),
    enabled: enabled && id !== null,
    staleTime: 0,
  });
}
