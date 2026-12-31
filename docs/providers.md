# Providers

A provider is a profile: name, base URL, model, and optional context window, vision flag and image model. The backend calls the profile's base URL directly with the OpenAI Python SDK.

## Presets

Presets fill in a base URL and a default model, both editable. Source: `frontend/src/lib/providers.ts`.

| Preset | Base URL | Default model |
| --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` |
| OpenRouter | `https://openrouter.ai/api/v1` | `openai/gpt-4o-mini` |
| Groq | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile` |
| DeepSeek | `https://api.deepseek.com` | `deepseek-flash` |
| Venice | `https://api.venice.ai/api/v1` | `venice-uncensored-1-2` (vision on, image model `seedream-v5-5`) |
| xAI (Grok) | `https://api.x.ai/v1` | `grok-4` (image model `grok-imagine-image-2.0`) |
| Together | `https://api.together.xyz/v1` | `meta-llama/Llama-3.3-70B-Instruct-Turbo` |
| Anthropic (OpenAI-compatible) | `https://api.anthropic.com/v1` | `claude-sonnet-5-5` |
| Dolphin | `https://api.dolphinllm.com/v1` | `uncensored` |
| Ollama (local, no key) | `http://localhost:11434/v1` | `llama3.2` |
| Custom | any OpenAI-compatible endpoint | none |

Pasting a key suggests a preset from its prefix; you always confirm.

The DeepSeek row was checked against <https://api-docs.deepseek.com> on 2026-11-05: the OpenAI-format base URL is `https://api.deepseek.com` (the SDK appends `/chat/completions`; a `/v1` suffix is no longer the documented form) and the model name to use is `deepseek-flash`. The old `deepseek-chat` name is not what the docs list now. The preset in `frontend/src/lib/providers.ts` still carries the old values until the frontend change updates it.

The free trial uses the same endpoint through a server-owned key; see [deploy/README.md](../deploy/README.md#free-trial-optional-off-by-default). The trial profile is not editable and its key is never shown.

When the provider lists token prices, the model picker in **Providers** and the chat header shows base input and output rates in USD per million tokens. **Free** shows models with both rates at zero. **Input ↑** and **Output ↑** put the cheapest rates first across the selected provider’s model families. Unpriced models stay in **All**. Image generation, tools and other extras can still cost money.

## Venice

Choose **Venice** in **Providers** and paste the key there. Venice keys have no distinctive prefix. The OS keychain stores the key locally. Deployed instances use the encrypted secrets file and existing master key. Keep the key out of `.env` and source control.

| Setting | Recommended configuration |
| --- | --- |
| Key moderation | Turn **safeMode** off on the key and keep **Illustrations → Moderation** at `low` for unblurred output. This pairing also avoids unexpected blur if moderation changes to `auto`. The [Venice image endpoint](https://docs.venice.ai/api-reference/endpoint/image/generations) documents `low` as unblurred and `auto` as following the key setting. |
| Deployed IP allowlist | If the key restricts IPs, add the deployed server’s **egress IP** to the key’s [IP allowlist](https://docs.venice.ai/api-reference/endpoint/api_keys/create) (`ipAllowlist`). A missing address causes HTTP 403. The browser’s address does not determine access. |
| Image size | Default `1024x1024`. Also accepts `auto`, `256x256`, `512x512`, `1536x1024`, `1024x1536`, `1792x1024` and `1024x1792`. The 1792-pixel sizes carry a 2K cost warning. |

Venice can silently fall back to its default image model for an unknown ID. When saving an HTTPS profile, Lumio checks the image model against `GET /models?type=image` and rejects a missing ID. The catalog is cached for ten minutes per endpoint and key. If the catalog is unavailable, the profile saves with a warning. Lumio always sends the saved image model unchanged.

Each `POST /images/generations` requests one image with a prompt of up to 5,000 characters, or fewer when the image model publishes a lower limit. Cast and style are kept whole where they fit; a long description is shortened first. The only request fields are `model`, `prompt`, `size`, `response_format` (`b64_json`), `moderation` and `anon_user_id` (account ID or `local`). Other chat providers get only `model`, `prompt` and `response_format`, because some reject the rest.

## Direct Seedream via BytePlus ModelArk

In **Providers → Edit → Illustration provider**, choose **ModelArk**, paste the BytePlus API key into **ModelArk API key** and save. Leave the chat key and base URL alone. Select the profile name again to restore its original image model. Switching retains both keys in separate entries in the OS keychain or encrypted server store. Removing the profile deletes both.

Lumio uses the [BytePlus ModelArk endpoint](https://docs.byteplus.com/en/docs/modelark/quick-start) at `https://ark.ap-southeast.bytepluses.com/api/v3`. Enable [Seedream 5.5](https://docs.byteplus.com/en/docs/ModelArk/seedream-5-5) (`dola-seedream-5-5-261028`) on the account. Lumio checks the [account catalog](https://docs.byteplus.com/en/docs/modelark/models-api) on save. The image request contains the saved model, composed prompt, size and Base64 response format. It also turns off the visible "AI generated" label that ModelArk adds by default. Venice moderation settings apply only when Venice handles images.

Standard 1.5K sizes (up to 2.60 MP, from `1536x1536` through `2688x896` 3:1) fall in the first [BytePlus output price tier](https://docs.byteplus.com/en/docs/ModelArk/model-pricing) ($0.02 per new image, $0.028 per edit), and HD 2K sizes (up to 4.62 MP, from `2048x2048` through `3456x1152`) fall in the second tier ($0.035 per new image, $0.043 per edit). 3K sizes (up to 8.29 MP, from `2880x2880` through `4896x1632`) fall in the third tier ($0.079 per new image, $0.087 per edit). ModelArk has no 3K preset, so Lumio sends exact pixels close to the [limit of 8,294,400 in total](https://ai.byteplus.com/ark/region:ap-southeast-1/docs/seedream-5-5); a 3072x3072 square is over it. Checked on 2026-12-31. Actual charges can vary with pricing changes and account discounts. Switching providers keeps the same session count and spend.

## Seedream 5.5 via BeatAPI

In **Providers → Edit → Illustration provider**, choose **BeatAPI** and an image model. It uses the BeatAPI key already saved on this profile, borrows one from a BeatAPI videos-only profile, or takes a new one. When pictures and videos both use BeatAPI, they share the key set under Illustrations. **BeatAPI Seedream 5.5 (images only)** is also a preset.

Both models use `POST https://api.beatapi.io/v1/images/tasks`, make one picture per task and take up to 10 reference pictures. Checked against the docs for [Seedream 5.5](https://beatapi.io/docs/api-reference/image-api/seedream-5-5) and [Seedream 5.5 Beta](https://beatapi.io/docs/api-reference/image-api/seedream-5-5-beta) on 2026-12-31:

| | `seedream-5.5` | `seedream-5.5-beta` |
| --- | --- | --- |
| 1K / 1.5K / 2K / 3K | $0.0149 / $0.0149 / $0.0264 / not available | $0.017 / $0.025 / $0.025 / $0.06 |
| Each reference picture | $0.0057 | free |
| Split a picture into layers | yes (not used by Lumio) | no |

- Both accept the ratios 21:9, 16:9, 3:2, 4:3, 1:1, 3:4, 2:3, 9:16 and `auto`. `auto` gives a square without references and may follow the references with them.
- BeatAPI takes a resolution and a ratio, not pixels, so sizes look like `2K 16:9`. The file can have more pixels than its resolution suggests (1K can come back at 2K size); it is billed as ordered.
- Prices are in `MODELS` in `app/image_beatapi.py` and reach the app with every price card. They are list prices; an account discount is not visible to Lumio.
- Lumio waits up to 15 minutes. A failed task is refunded, and one that BeatAPI calls retryable is repeated once. After Stop or a timeout, a task that already started is still billed; a timeout counts towards the session's estimated spend.

## Requirements

- An OpenAI-compatible `/chat/completions` endpoint with streaming.
- `/models` is used by the Providers dialog to test a key and list models. A provider without it can still be used by typing the model name.
- Base URLs must be `https`, except localhost.
- Vision, the image model and the context window are set by you; Lumio cannot detect them.
- Image generation uses `/images/generations` with `b64_json` responses.

## Compatibility

Presets are conveniences, not a compatibility guarantee. This repository's tests exercise provider paths only against a local stub server, so behavior against each live API is not verified here. Providers differ in what they support, for example image generation, vision and streaming usage counts (which feed the context meter).

## Local versus deployed

- **Local:** one set of profiles in `profiles.json`; keys in the OS keychain. A local Ollama works.
- **Deployed:** each account has its own profiles and keys. Provider URLs must resolve to public addresses, so a local Ollama cannot be used from a server. A saved key is never sent to a different base URL than the one it was saved for.
- **Legacy key:** a `DOLPHINLLM_API_KEY` in `.env` still works as a fallback for setups that predate profiles; it becomes the "Dolphin" profile. On a server it belongs to the account named by `DOLPHINLLM_ADMIN_USER`.
