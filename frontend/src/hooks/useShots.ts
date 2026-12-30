import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { selectShot, useShotsStore } from "../store/shots";
import type { Shot, ShotCreateBody, ShotUpdateBody } from "../types";

export const shotsKey = ["shots"] as const;

export function useShots(enabled = true) {
  return useQuery({ queryKey: shotsKey, queryFn: api.listShots, enabled });
}

const isSelected = (id: string) => useShotsStore.getState().selected?.id === id;

export function useShotActions() {
  const qc = useQueryClient();
  const change = (next: (list: Shot[]) => Shot[]) => {
    qc.setQueryData<Shot[]>(shotsKey, (list) => next(list ?? []));
    void qc.invalidateQueries({ queryKey: shotsKey });
  };

  const create = useMutation({
    mutationFn: (body: ShotCreateBody) => api.createShot(body),
    onSuccess: (created) => change((list) => [created, ...list]),
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: ShotUpdateBody }) => api.updateShot(id, body),
    onSuccess: (updated) => {
      change((list) => list.map((s) => (s.id === updated.id ? updated : s)));
      if (isSelected(updated.id)) selectShot(updated);
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteShot(id),
    onSuccess: (_, id) => {
      change((list) => list.filter((s) => s.id !== id));
      if (isSelected(id)) selectShot(null);
    },
  });

  return { create, update, remove };
}
