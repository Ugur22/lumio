import type { QueryClient } from "@tanstack/react-query";
import { resetScrollMemory } from "./scrollMemory";
import { useCharacterPicks } from "../store/characterPicks";
import { useNotifications } from "../store/notifications";
import { useStream } from "../store/stream";
import { clearUserStorage } from "./auth";

// Everything the previous user's session left in the browser, so the next sign-in starts empty.
// Component state (drafts, open dialogs) goes with the unmounted app; this covers what outlives it.
export function resetClientState(qc: QueryClient) {
  void qc.cancelQueries();
  qc.clear();
  useStream.getState().clearAll();
  useCharacterPicks.getState().clearAll();
  useNotifications.getState().clear();
  resetScrollMemory();
  clearUserStorage();
}
