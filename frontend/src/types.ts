// The shapes of the API are generated from models.py into api.gen.ts (`make types`); `make check` fails when it is stale.
// This file gives them their short names and holds what the schema cannot describe: SSE payloads and live-only state.
import type { components } from "./api.gen";

type Schema<K extends keyof components["schemas"]> = components["schemas"][K];

export type Role = Schema<"Message">["role"];

export type VisualBrief = Schema<"VisualBrief">;
export type Visuals = Schema<"Visuals">;
export type Character = Schema<"Character">;
export type CharacterImage = Schema<"CharacterImage">;
export type CharacterCreateBody = Schema<"CharacterCreate">;
export type CharacterUpdateBody = Schema<"CharacterUpdate">;
export type CharacterImageAddBody = Schema<"CharacterImageAdd">;
export type ChatCharactersBody = Schema<"ChatCharactersUpdate">;
export type Shot = Schema<"Shot">;
export type ShotCreateBody = Schema<"ShotCreate">;
export type ShotUpdateBody = Schema<"ShotUpdate">;
export type MediaStats = Schema<"MediaStats">;
export type MediaItem = Schema<"MediaItem">;
export type MediaLibraryPage = Schema<"MediaLibraryPage">;
export type FailedImage = Schema<"FailedImage">;
export type ProposedImage = Schema<"ProposedImage">;
export type VideoRef = Schema<"VideoRef">;
export type UploadedVideo = Schema<"UploadedVideo">;
export type Transcript = Schema<"Transcript">;
export type FailedVideo = Schema<"FailedVideo">;
export type ProposedVideo = Schema<"ProposedVideo">;
export type AcceptVideoBody = Schema<"AcceptVideo">;
export type VideoProvider = Schema<"ProfileView">["video_provider"];
export type VideoModel = ProposedVideo["model"];
export type VideoResolution = ProposedVideo["resolution"];
export type VideoRatio = ProposedVideo["ratio"];
export type Brainstorm = Schema<"Brainstorm">;
export type BrainstormStep = Schema<"BrainstormStep">;
export type BrainstormAnswerBody = Schema<"BrainstormAnswer">;

export interface IllustrationFailure {
  id?: string;
  prompt: string;
  status: number | null;
  detail: string;
}

export type Source = Schema<"Source">;
export type SourceRef = Pick<Source, "url" | "title">;
export type ImageRef = Schema<"ImageRef">;
// What the browser uploads: base64 without the `data:` prefix.
export type ImageUpload = Schema<"ImageData">;
export type Message = Schema<"Message">;
export type LoreEntry = Schema<"LoreEntry-Output">;
export type Chat = Schema<"Chat">;
export type ChatSummary = Schema<"ChatSummary">;

// null model clears the override (and the window); a null window means the model's size is unknown.
export type ChatModelBody = Schema<"ChatModelUpdate">;
// Omitted profile_id leaves the chat's provider alone; null clears it (follow the default).
export type BehaviorBody = Schema<"BehaviorUpdate">;
export type StoryBody = Schema<"StoryUpdate">;
export type SummaryBody = Schema<"SummaryUpdate">;

export type ContextParts = Schema<"ContextParts">;
export type ContextInfo = Schema<"ContextInfo">;

// The SSE `reasoning` event: one per reasoning delta, shown live and never saved. Providers that hide their reasoning send none.
export interface ReasoningEvent {
  text: string;
}

// The chat as sent in the SSE `done` event.
// `trial` is only present on replies the free trial paid for.
export type DoneChat = Chat & { usage: Schema<"Usage"> | null; context: ContextInfo; trial?: { remaining: number } };

export type Profile = Schema<"ProfileView">;
// Where the server keeps saved keys: the OS keychain locally, a file on a deployed host.
export type KeyStore = Profile["key_store"];
export type ProfileList = Schema<"ProfileList">;
export type NewProfileBody = Schema<"NewProfile">;
// For context_window and image_model, omitted leaves it unchanged and null clears it.
export type EditProfileBody = Schema<"EditProfile">;

export type WebStatus = Schema<"WebStatus">;
export type ModelsQuery = Schema<"ModelsQuery">;
export type ModelsResult = Schema<"ModelsResult">;

export type TrialStatus = Schema<"TrialStatus">;

export type UserView = Schema<"UserView">;
export type LoginBody = Schema<"LoginBody">;
export type RegisterBody = Schema<"RegisterBody">;
export type PasswordChange = Schema<"PasswordChange">;

export type InviteKind = Schema<"InviteCreate">["kind"];
export type InviteCreate = Schema<"InviteCreate">;
// `code` is in this response only; the list never has it.
export type InviteCreated = Schema<"InviteCreated">;
export type InviteItem = Schema<"InviteItem">;
export type InviteStatus = InviteItem["status"];
export type InviteCheck = Schema<"InviteCheck">;
export type InviteReason = NonNullable<InviteCheck["reason"]>;
