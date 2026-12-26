import { useState } from "react";
import { USER_STORAGE_PREFIX } from "../lib/auth";

const VIDEO_KEY = `${USER_STORAGE_PREFIX}video`;

function saved(): boolean {
  try {
    return localStorage.getItem(VIDEO_KEY) === "on";
  } catch {
    return false;
  }
}

export function useVideoToggle(): [boolean, (on: boolean) => void] {
  const [video, setVideo] = useState(saved);
  function change(on: boolean) {
    setVideo(on);
    try {
      if (on) localStorage.setItem(VIDEO_KEY, "on");
      else localStorage.removeItem(VIDEO_KEY);
    } catch {
      /* persisting is best effort */
    }
  }
  return [video, change];
}
