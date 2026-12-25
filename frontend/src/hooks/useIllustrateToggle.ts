import { useState } from "react";
import { USER_STORAGE_PREFIX } from "../lib/auth";

const ILLUSTRATE_KEY = `${USER_STORAGE_PREFIX}illustrate`;

function saved(): boolean {
  try {
    return localStorage.getItem(ILLUSTRATE_KEY) === "on";
  } catch {
    return false;
  }
}

export function useIllustrateToggle(): [boolean, (on: boolean) => void] {
  const [illustrate, setIllustrate] = useState(saved);
  function change(on: boolean) {
    setIllustrate(on);
    try {
      if (on) localStorage.setItem(ILLUSTRATE_KEY, "on");
      else localStorage.removeItem(ILLUSTRATE_KEY);
    } catch {
      /* persisting is best effort */
    }
  }
  return [illustrate, change];
}
