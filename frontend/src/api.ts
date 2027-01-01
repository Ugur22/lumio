import { createSseParser } from "./lib/sse";
import { normalizeTrial } from "./lib/trial";
import type {
  AcceptVideoBody,
  BrainstormAnswerBody,
  Character,
  CharacterCreateBody,
  CharacterImageAddBody,
  CharacterUpdateBody,
  Shot,
  ShotCreateBody,
  ShotUpdateBody,
  Chat,
  ChatSummary,
  ChatModelBody,
  ContextInfo,
  DoneChat,
  EditProfileBody,
  IllustrationFailure,
  InviteCheck,
  InviteCreate,
  InviteCreated,
  InviteItem,
  ImageUpload,
  ModelsQuery,
  ModelsResult,
  LoginBody,
  MediaLibraryPage,
  MediaStats,
  NewProfileBody,
  PasswordChange,
  ProfileList,
  ReasoningEvent,
  RegisterBody,
  UserView,
  SourceRef,
  BehaviorBody,
  StoryBody,
  SummaryBody,
  Transcript,
  TrialStatus,
  UploadedVideo,
  WebStatus,
  VisualBrief,
  Visuals,
} from "./types";

interface ValidationIssue {
  msg?: string;
}

function errorMessage(detail: unknown, fallback: string): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const msgs = (detail as ValidationIssue[]).map((d) => d.msg).filter(Boolean);
    if (msgs.length) return msgs.join("; ");
  }
  return detail == null ? fallback : JSON.stringify(detail);
}

// `status` lets callers word 409/422/502 for the action that failed.
export class ApiError extends Error {
  status: number;
  // Seconds from a 429's Retry-After header, when it sent a usable one.
  retryAfter?: number;
  constructor(message: string, status: number, retryAfter?: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

// A 401 on any request after sign-in means the session is gone. api.ts stays free of app state, so the
// session store registers what to do about it.
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler;
}

function retryAfterSeconds(res: Response): number | undefined {
  const n = Number(res.headers.get("Retry-After"));
  return Number.isFinite(n) && n > 0 ? Math.ceil(n) : undefined;
}

async function apiFailure(res: Response, announce: boolean): Promise<ApiError> {
  const body = (await res.json().catch(() => ({}))) as { detail?: unknown };
  // The login and register forms show their own 401, so those requests do not end the session.
  if (res.status === 401 && announce) onUnauthorized?.();
  return new ApiError(errorMessage(body.detail, res.statusText || `HTTP ${res.status}`), res.status, retryAfterSeconds(res));
}

async function request<T>(path: string, init: RequestInit = {}, announce = true): Promise<T> {
  const res = await fetch("/api" + path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init.headers },
  });
  if (!res.ok) throw await apiFailure(res, announce);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

// Tolerant of missing fields: the note is secondary and must never break the stream.
export function parseIllustrationFailure(payload: Record<string, unknown>): IllustrationFailure {
  return {
    ...(typeof payload.id === "string" && { id: payload.id }),
    prompt: typeof payload.prompt === "string" ? payload.prompt : "",
    status: typeof payload.status === "number" ? payload.status : null,
    detail: typeof payload.detail === "string" ? payload.detail : "",
  };
}

interface StreamOptions {
  images: ImageUpload[];
  videos?: string[];
  characterIds?: string[];
  web: boolean;
  illustrate: boolean;
  video?: boolean;
  signal: AbortSignal;
  onDelta: (text: string) => void;
  onReasoning?: (text: string) => void;
  onSources: (sources: SourceRef[], notes: string[], query: string | null) => void;
  onIllustrationFailed: (failure: IllustrationFailure) => void;
}

// Resolves with the saved chat once the server sends `done`. Aborting rejects with an
// AbortError; the server then saves whatever text it had already streamed.
async function streamMessage(id: string, content: string, opts: StreamOptions): Promise<DoneChat> {
  const { images, videos, characterIds, web, illustrate, video = false, signal, onDelta, onReasoning, onSources, onIllustrationFailed } = opts;
  const res = await fetch(`/api/chats/${id}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      content,
      images,
      ...(videos && videos.length > 0 ? { videos } : {}),
      ...(characterIds && characterIds.length > 0 ? { character_ids: characterIds } : {}),
      web,
      illustrate,
      video,
      confirm_images: true,
      brainstorm: true,
    }),
    signal,
  });
  if (!res.ok) throw await apiFailure(res, true);
  if (!res.body) throw new Error(res.statusText || `HTTP ${res.status}`);

  let chat: DoneChat | null = null;
  let failure: string | null = null;
  const feed = createSseParser(({ event, data }) => {
    const payload = JSON.parse(data) as Record<string, unknown>;
    if (event === "delta") onDelta(payload.text as string);
    else if (event === "reasoning") {
      const { text } = payload as Partial<ReasoningEvent>;
      if (typeof text === "string") onReasoning?.(text);
    }
    else if (event === "sources") onSources(
        (payload.sources as SourceRef[] | undefined) ?? [],
        (payload.notes as string[] | undefined) ?? [],
        typeof payload.query === "string" ? payload.query : null,
      );
    // Images are delivered with `done` (stored on the saved message), so the live event needs no handling.
    else if (event === "image") return;
    else if (event === "illustration_failed") onIllustrationFailed(parseIllustrationFailure(payload));
    else if (event === "done") chat = payload as unknown as DoneChat;
    else if (event === "error") failure = errorMessage(payload.detail, "Stream failed");
  });

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    feed(value);
  }

  if (failure !== null) throw new Error(failure);
  if (chat === null) throw new Error("Connection closed before the reply finished");
  return chat;
}

export const imageUrl = (chatId: string, imageId: string) => `/api/chats/${chatId}/images/${imageId}`;
export async function fetchImage(chatId: string, imageId: string, signal: AbortSignal): Promise<Blob> {
  const res = await fetch(imageUrl(chatId, imageId), { signal });
  if (!res.ok) throw await apiFailure(res, true);
  return res.blob();
}
export const videoUrl = (chatId: string, videoId: string) => `/api/chats/${chatId}/videos/${videoId}`;
export const characterImageUrl = (characterId: string, imageId: string) =>
  `/api/characters/${characterId}/images/${imageId}`;

async function uploadVideo(chatId: string, file: File, mediaType?: string, signal?: AbortSignal): Promise<UploadedVideo> {
  const safeFilename = file.name ? file.name.replace(/[^\x20-\x7e]/g, "_") : "";
  const res = await fetch(`/api/chats/${chatId}/videos/upload`, {
    method: "POST",
    headers: {
      "Content-Type": mediaType || file.type || "video/mp4",
      ...(safeFilename ? { "X-Filename": safeFilename } : {}),
    },
    body: file,
    signal,
  });
  if (!res.ok) throw await apiFailure(res, true);
  return (await res.json()) as UploadedVideo;
}

async function transcribe(audio: Blob, signal?: AbortSignal): Promise<string> {
  const res = await fetch("/api/transcribe", { method: "POST", headers: { "Content-Type": audio.type }, body: audio, signal });
  if (!res.ok) throw await apiFailure(res, true);
  return ((await res.json()) as Transcript).text;
}

export const api = {
  me: () => request<UserView>("/auth/me", {}, false),
  login: (body: LoginBody) => request<UserView>("/auth/login", { method: "POST", body: JSON.stringify(body) }, false),
  register: (body: RegisterBody) =>
    request<UserView>("/auth/register", { method: "POST", body: JSON.stringify(body) }, false),
  // Throttled per IP and every call counts, so it is called once per page load.
  checkInvite: (invite: string) =>
    request<InviteCheck>("/auth/invite-check", { method: "POST", body: JSON.stringify({ invite }) }, false),
  listInvites: () => request<InviteItem[]>("/admin/invites"),
  createInvite: (body: InviteCreate) =>
    request<InviteCreated>("/admin/invites", { method: "POST", body: JSON.stringify(body) }),
  revokeInvite: (id: string) => request<void>(`/admin/invites/${encodeURIComponent(id)}`, { method: "DELETE" }),
  logout: () => request<void>("/auth/logout", { method: "POST" }),
  changePassword: (body: PasswordChange) =>
    request<void>("/auth/password", { method: "POST", body: JSON.stringify(body) }),
  listChats: () => request<ChatSummary[]>("/chats"),
  listArchivedChats: (): Promise<ChatSummary[]> =>
    request<unknown>("/chats?archived=true").then((v) => (Array.isArray(v) ? (v as ChatSummary[]) : [])),
  createChat: () => request<Chat>("/chats", { method: "POST" }),
  getChat: (id: string) => request<Chat>(`/chats/${id}`),
  renameChat: (id: string, title: string) =>
    request<Chat>(`/chats/${id}`, { method: "PATCH", body: JSON.stringify({ title }) }),
  pinChat: (id: string, pinned: boolean) =>
    request<Chat>(`/chats/${id}/pin`, { method: "PUT", body: JSON.stringify({ pinned }) }),
  archiveChat: (id: string, archived: boolean) =>
    request<Chat>(`/chats/${id}/archive`, { method: "PUT", body: JSON.stringify({ archived }) }),
  deleteChat: (id: string) => request<void>(`/chats/${id}`, { method: "DELETE" }),
  sendMessage: streamMessage,
  cancelReply: (id: string) => request<void>(`/chats/${id}/messages/cancel`, { method: "POST" }),
  getMediaStats: () => request<MediaStats>("/media/stats"),
  listMedia: (params?: { kind?: "all" | "image" | "video"; sort?: "newest" | "oldest"; q?: string; limit?: number; offset?: number }) => {
    const search = new URLSearchParams();
    if (params?.kind && params.kind !== "all") search.set("kind", params.kind);
    if (params?.sort && params.sort !== "newest") search.set("sort", params.sort);
    if (params?.q?.trim()) search.set("q", params.q.trim());
    if (params?.limit !== undefined) search.set("limit", String(params.limit));
    if (params?.offset) search.set("offset", String(params.offset));
    const qs = search.toString();
    return request<MediaLibraryPage>(`/media${qs ? `?${qs}` : ""}`);
  },
  getVisuals: (id: string) => request<Visuals>(`/chats/${id}/visuals`),
  saveVisuals: (id: string, body: VisualBrief) =>
    request<Visuals>(`/chats/${id}/visuals`, { method: "PUT", body: JSON.stringify(body) }),
  retryImage: (id: string, imageId: string, propose: boolean) =>
    request<Chat>(`/chats/${id}/images/${imageId}/retry${propose ? "?propose=true" : ""}`, { method: "POST" }),
  generateImage: (id: string, imageId: string, price: number | null, prompt: string, size?: string, characterIds?: string[]) =>
    request<Chat>(`/chats/${id}/images/${imageId}/generate`, {
      method: "POST",
      body: JSON.stringify({
        price,
        prompt,
        size,
        ...(characterIds !== undefined ? { character_ids: characterIds } : {}),
      }),
    }),
  pictureScene: (id: string, seq: number, prompt?: string, editOf?: string, editSources?: string[], characterIds?: string[]) =>
    request<Chat>(`/chats/${id}/scene`, {
      method: "POST",
      body: JSON.stringify({
        seq,
        prompt,
        edit_of: editOf,
        ...(editSources && editSources.length > 1 ? { edit_sources: editSources } : {}),
        ...(characterIds !== undefined ? { character_ids: characterIds } : {}),
      }),
    }),
  listCharacters: (): Promise<Character[]> =>
    request<unknown>("/characters").then((v) => (Array.isArray(v) ? (v as Character[]) : [])),
  createCharacter: (body: CharacterCreateBody) =>
    request<Character>("/characters", { method: "POST", body: JSON.stringify(body) }),
  updateCharacter: (id: string, body: CharacterUpdateBody) =>
    request<Character>(`/characters/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteCharacter: (id: string) => request<void>(`/characters/${id}`, { method: "DELETE" }),
  addCharacterImages: (id: string, body: CharacterImageAddBody) =>
    request<Character>(`/characters/${id}/images`, { method: "POST", body: JSON.stringify(body) }),
  deleteCharacterImage: (id: string, imageId: string) =>
    request<Character>(`/characters/${id}/images/${imageId}`, { method: "DELETE" }),
  getChatCharacters: (chatId: string): Promise<Character[]> =>
    request<unknown>(`/chats/${chatId}/characters`).then((v) => (Array.isArray(v) ? (v as Character[]) : [])),
  setChatCharacters: (chatId: string, characterIds: string[]) =>
    request<Character[]>(`/chats/${chatId}/characters`, {
      method: "PUT",
      body: JSON.stringify({ character_ids: characterIds }),
    }),
  listShots: (): Promise<Shot[]> => request<unknown>("/shots").then((v) => (Array.isArray(v) ? (v as Shot[]) : [])),
  createShot: (body: ShotCreateBody) => request<Shot>("/shots", { method: "POST", body: JSON.stringify(body) }),
  updateShot: (id: string, body: ShotUpdateBody) => request<Shot>(`/shots/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteShot: (id: string) => request<void>(`/shots/${id}`, { method: "DELETE" }),
  answerBrainstorm: (id: string, body: BrainstormAnswerBody) =>
    request<Chat>(`/chats/${id}/brainstorm`, { method: "POST", body: JSON.stringify(body) }),
  skipImage: (id: string, imageId: string) => request<Chat>(`/chats/${id}/images/${imageId}/proposal`, { method: "DELETE" }),
  uploadVideo,
  transcribe,
  generateVideo: (id: string, videoId: string, body: AcceptVideoBody) =>
    request<Chat>(`/chats/${id}/videos/${videoId}/generate`, { method: "POST", body: JSON.stringify(body) }),
  skipVideo: (id: string, videoId: string) => request<Chat>(`/chats/${id}/videos/${videoId}/proposal`, { method: "DELETE" }),
  proposeVideo: (id: string, seq: number, prompt?: string, sourceImage?: string, sourceVideos?: string[], sourceImages?: string[]) =>
    request<Chat>(`/chats/${id}/videos/propose`, {
      method: "POST",
      body: JSON.stringify({
        seq,
        ...(prompt !== undefined && { prompt }),
        ...(sourceImage && { source_image: sourceImage }),
        ...(sourceImages && sourceImages.length > 0 && { source_images: sourceImages }),
        ...(sourceVideos && sourceVideos.length > 0 && { source_videos: sourceVideos }),
      }),
    }),
  saveStory: (id: string, body: StoryBody) =>
    request<Chat>(`/chats/${id}/story`, { method: "PUT", body: JSON.stringify(body) }),
  saveBehavior: (id: string, body: BehaviorBody) =>
    request<Chat>(`/chats/${id}/behavior`, { method: "PUT", body: JSON.stringify(body) }),
  setChatModel: (id: string, body: ChatModelBody) =>
    request<Chat>(`/chats/${id}/model`, { method: "PUT", body: JSON.stringify(body) }),
  // Proposes a summary; nothing is saved until saveSummary.
  summarize: (id: string) => request<SummaryBody>(`/chats/${id}/summarize`, { method: "POST" }),
  saveSummary: (id: string, body: SummaryBody) =>
    request<Chat>(`/chats/${id}/summary`, { method: "PUT", body: JSON.stringify(body) }),
  getContext: (id: string) => request<ContextInfo>(`/chats/${id}/context`),
  listProfiles: () => request<ProfileList>("/profiles"),
  createProfile: (body: NewProfileBody) =>
    request<ProfileList>("/profiles", { method: "POST", body: JSON.stringify(body) }),
  editProfile: (id: string, body: EditProfileBody) =>
    request<ProfileList>(`/profiles/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteProfile: (id: string) => request<ProfileList>(`/profiles/${id}`, { method: "DELETE" }),
  activateProfile: (id: string) => request<ProfileList>(`/profiles/${id}/activate`, { method: "POST" }),
  getTrial: (): Promise<TrialStatus> => request<unknown>("/trial").then(normalizeTrial),
  getWebStatus: () => request<WebStatus>("/web"),
  setWebKey: (key: string) => request<WebStatus>("/web/key", { method: "PUT", body: JSON.stringify({ key }) }),
  deleteWebKey: () => request<WebStatus>("/web/key", { method: "DELETE" }),
  listModels: (body: ModelsQuery) =>
    request<ModelsResult>("/profiles/models", { method: "POST", body: JSON.stringify(body) }),
};
