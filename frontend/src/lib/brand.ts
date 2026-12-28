export const APP_NAME = "Lumio";

export const isLocalHost = (hostname: string): boolean => ["localhost", "127.0.0.1"].includes(hostname);

// Marks this machine's copy, so it is not mistaken for the live site.
export const IS_LOCAL = typeof window !== "undefined" && isLocalHost(window.location.hostname);

export const pageTitle = (unread = 0, local = IS_LOCAL): string =>
  `${unread > 0 ? `(${unread}) ` : ""}${local ? "Local · " : ""}${APP_NAME}`;
