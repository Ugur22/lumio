import { create } from "zustand";
import type { Shot } from "../types";

// What the shots dialog shows: the library, or the form for one shot (`shot` when editing, `text` to start a new one from).
export type ShotsView = { kind: "list" } | { kind: "form"; shot?: Shot; text?: string; onSaved?: () => void };

interface ShotsState {
  view: ShotsView | null;
  // The scene the next picture uses. It stays after sending, so the same picture can be made again.
  selected: Shot | null;
}

export const useShotsStore = create<ShotsState>(() => ({ view: null, selected: null }));

export const openShots = () => useShotsStore.setState({ view: { kind: "list" } });
export const openNewShot = (text = "", onSaved?: () => void) => useShotsStore.setState({ view: { kind: "form", text, onSaved } });
export const openEditShot = (shot: Shot) => useShotsStore.setState({ view: { kind: "form", shot } });
export const closeShots = () => useShotsStore.setState({ view: null });
export const selectShot = (selected: Shot | null) => useShotsStore.setState({ selected });
