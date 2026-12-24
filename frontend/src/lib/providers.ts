import type { NewProfileBody, Profile, ProfileList } from "../types";

export interface Preset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  needsKey: boolean;
  // Whether the preset's default model reads images; the user can change it per profile.
  vision: boolean;
  // Default image-generation model, if the provider has one.
  imageModel?: string;
  // Only used to suggest a preset when a key is pasted; the user always confirms.
  keyPrefixes: string[];
}

export const PRESETS: Preset[] = [
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", needsKey: true, vision: true, keyPrefixes: ["sk-"] },
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini", needsKey: true, vision: true, keyPrefixes: ["sk-or-"] },
  { id: "groq", label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", needsKey: true, vision: false, keyPrefixes: ["gsk_"] },
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com", model: "deepseek-flash", needsKey: true, vision: false, keyPrefixes: [] },
  { id: "venice", label: "Venice", baseUrl: "https://api.venice.ai/api/v1", model: "venice-uncensored-1-2", needsKey: true, vision: true, imageModel: "seedream-v5-5", keyPrefixes: [] },
  { id: "xai", label: "xAI (Grok)", baseUrl: "https://api.x.ai/v1", model: "grok-4", needsKey: true, vision: true, imageModel: "grok-imagine-image-2.0", keyPrefixes: ["xai-"] },
  { id: "together", label: "Together", baseUrl: "https://api.together.xyz/v1", model: "meta-llama/Llama-3.3-70B-Instruct-Turbo", needsKey: true, vision: false, keyPrefixes: [] },
  { id: "anthropic", label: "Anthropic (OpenAI-compatible)", baseUrl: "https://api.anthropic.com/v1", model: "claude-sonnet-5-5", needsKey: true, vision: true, keyPrefixes: ["sk-ant-"] },
  { id: "dolphin", label: "Dolphin", baseUrl: "https://api.dolphinllm.com/v1", model: "uncensored", needsKey: true, vision: false, keyPrefixes: [] },
  { id: "ollama", label: "Ollama (local)", baseUrl: "http://localhost:11434/v1", model: "llama3.2", needsKey: false, vision: false, keyPrefixes: [] },
  { id: "custom", label: "Custom", baseUrl: "", model: "", needsKey: true, vision: false, keyPrefixes: [] },
];

// A chat's own provider wins unless it was deleted, in which case the chat quietly follows the default.
export function effectiveProfile(
  list: ProfileList | undefined,
  chatProfileId: string | null | undefined,
): { profile: Profile | undefined; fellBack: boolean } {
  const own = chatProfileId ? list?.profiles.find((p) => p.id === chatProfileId) : undefined;
  if (own) return { profile: own, fellBack: false };
  return {
    profile: list?.profiles.find((p) => p.id === list.active),
    fellBack: Boolean(chatProfileId) && list !== undefined,
  };
}

// The trial's provider is the server's, so its stored name means nothing to the person using it.
export const profileLabel = (p: Pick<Profile, "name" | "managed">): string => (p.managed ? "Free trial" : p.name);

export const presetById = (id: string) => PRESETS.find((p) => p.id === id);

// The longest matching prefix wins, so "sk-or-" beats the generic "sk-".
export function detectPreset(key: string): Preset | undefined {
  const k = key.trim();
  let best: { preset: Preset; len: number } | undefined;
  for (const preset of PRESETS) {
    for (const prefix of preset.keyPrefixes) {
      if (k.startsWith(prefix) && (!best || prefix.length > best.len)) best = { preset, len: prefix.length };
    }
  }
  return best?.preset;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export const MODELARK_MODEL = "dola-seedream-5-5-261028";

export function illustrationForm(profile: Profile | null, presetModel = "") {
  const direct = profile?.image_provider === "modelark";
  return {
    direct,
    model: (direct ? profile.profile_image_model : profile?.image_model) ?? presetModel,
    arkKey: "",
    size: profile?.image_size ?? "1024x1024",
    moderation: profile?.image_moderation ?? "low",
    budget: String(profile?.image_budget ?? 0),
    confirm: profile?.image_confirm ?? true,
    writer: profile?.scene_writer ?? "",
    writerModel: profile?.scene_writer_model ?? "",
  };
}

type IllustrationForm = ReturnType<typeof illustrationForm>;

export const formImageModel = (form: IllustrationForm) => (form.direct ? MODELARK_MODEL : form.model.trim());

export function illustrationBody(form: IllustrationForm) {
  const model = formImageModel(form);
  return {
    image_model: model || null,
    image_provider: form.direct ? "modelark" : "profile",
    ...(form.direct && { profile_image_model: form.model.trim() || null }),
    ...(form.direct && form.arkKey.trim() && { modelark_key: form.arkKey.trim() }),
    ...(model && { image_size: form.size, image_moderation: form.moderation, image_budget: Number(form.budget), image_confirm: form.confirm,
      scene_writer: form.writer, scene_writer_model: form.writerModel.trim() }),
  } satisfies Partial<NewProfileBody>;
}

export function illustrationChanged(form: IllustrationForm, profile: Profile): boolean {
  const model = formImageModel(form);
  return (
    form.direct !== (profile.image_provider === "modelark") ||
    form.arkKey.trim() !== "" ||
    (model || null) !== (profile.image_model ?? null) ||
    (Boolean(model) &&
      (form.size !== profile.image_size ||
        form.moderation !== profile.image_moderation ||
        Number(form.budget) !== profile.image_budget ||
        form.confirm !== profile.image_confirm ||
        form.writer !== profile.scene_writer ||
        form.writerModel.trim() !== profile.scene_writer_model))
  );
}
