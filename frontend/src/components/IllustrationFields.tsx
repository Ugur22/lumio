import { Field, Label } from "@headlessui/react";
import { useProfiles } from "../hooks/useProfiles";
import type { illustrationForm } from "../lib/providers";
import type { Profile } from "../types";
import { CheckboxField, Select, TextField, focusRing } from "./ui";

const fixedSizes: Profile["image_size"][] = ["1024x1024", "1536x1024", "1024x1536", "1792x1024", "1024x1792"];
const veniceSizes: Profile["image_size"][] = ["auto", "256x256", "512x512", ...fixedSizes];
const modelarkSizeOptions: { value: Profile["image_size"]; label: string }[] = [
  { value: "1536x1536", label: "1536x1536 · Square 1:1 (1.5K)" },
  { value: "1872x1248", label: "1872x1248 · Photo 3:2 (1.5K)" },
  { value: "1248x1872", label: "1248x1872 · Portrait 2:3 (1.5K)" },
  { value: "2048x1152", label: "2048x1152 · Wide 16:9 (1.5K)" },
  { value: "1152x2048", label: "1152x2048 · Phone 9:16 (1.5K)" },
  { value: "2352x1008", label: "2352x1008 · Cinema 21:9 (1.5K)" },
  { value: "2688x896", label: "2688x896 · Strip 3:1 (1.5K)" },
  { value: "2048x2048", label: "2048x2048 · Square 1:1 (2K HD)" },
  { value: "2496x1664", label: "2496x1664 · Photo 3:2 (2K HD)" },
  { value: "1664x2496", label: "1664x2496 · Portrait 2:3 (2K HD)" },
  { value: "2816x1584", label: "2816x1584 · Wide 16:9 (2K HD)" },
  { value: "1584x2816", label: "1584x2816 · Phone 9:16 (2K HD)" },
  { value: "3136x1344", label: "3136x1344 · Cinema 21:9 (2K HD)" },
  { value: "3456x1152", label: "3456x1152 · Strip 3:1 (2K HD)" },
];
const modelarkSizes = modelarkSizeOptions.map((o) => o.value);
const legacyModelarkUpgrade: Partial<Record<Profile["image_size"], Profile["image_size"]>> = {
  "1024x1024": "1536x1536",
  "1536x1024": "1872x1248",
  "1024x1536": "1248x1872",
  "1792x1024": "2048x1152",
  "1024x1792": "1152x2048",
};
const options = (values: string[]) => values.map((value) => ({ value, label: value }));

type SizeOption = { value: string; label: string };
const withCurrent = (list: SizeOption[], current: string) =>
  list.some((o) => o.value === current) ? list : [{ value: current, label: current }, ...list];

type Form = ReturnType<typeof illustrationForm>;
interface FormProps {
  form: Form;
  onChange: (form: Form) => void;
}

function SizeField({ form, onChange, sizes }: FormProps & { sizes: SizeOption[] }) {
  return (
    <Field className="flex flex-col gap-1">
      <Label className="text-[13px] font-medium">Image size</Label>
      <Select value={form.size} onChange={(value) => onChange({ ...form, size: value as Profile["image_size"] })} options={withCurrent(sizes, form.size)} />
    </Field>
  );
}

function BudgetField({ form, onChange, className }: FormProps & { className?: string }) {
  return (
    <TextField fieldClassName={className} label="Image budget" type="number" min={0} step={1} required
      description="Images per chat this session. Set to 0 for unlimited."
      value={form.budget} onChange={(e) => onChange({ ...form, budget: e.target.value })} />
  );
}

function ConfirmField({ form, onChange }: FormProps) {
  return (
    <CheckboxField className="sm:col-span-2" label="Ask before generating"
      description="Shows the price of each picture and waits for your click."
      checked={form.confirm} onChange={(value) => onChange({ ...form, confirm: value })} />
  );
}

export function ImageOnlyFields(props: FormProps) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <p className="text-[13px] text-muted sm:col-span-2">
        Your message goes straight to Seedream 5.5 at BytePlus, about $0.02 per image (+$0.008 per reference image). It draws only: it can&apos;t chat and doesn&apos;t
        see earlier messages, so describe the whole picture each time.
      </p>
      <SizeField {...props} sizes={modelarkSizeOptions} />
      <BudgetField {...props} />
      <ConfirmField {...props} />
    </div>
  );
}

const SEEDREAM_NOTE = "Seedream 5.5 · about $0.02 per new picture ($0.035 in 2K HD), +$0.008 per reference image. BytePlus receives the picture prompt with matching cast and style, and any reference pictures. Chat stays with your chat provider.";

interface Props extends FormProps {
  name: string;
  venice: boolean;
  configured: boolean;
  error?: string;
}

export function IllustrationFields({ name, venice, configured, form, onChange, error }: Props) {
  const { direct, model, size, moderation, arkKey, keyFrom, writer, writerModel } = form;
  const profiles = useProfiles().data?.profiles ?? [];
  const sharedKeys = profiles.filter((p) => p.image_only).map((p) => ({ value: p.id, label: `Use the key of ${p.name}` }));
  const sharing = sharedKeys.some((k) => k.value === keyFrom);
  const writers = profiles.filter((p) => !p.managed && !p.image_only && !p.video_only).map((p) => ({ value: p.id, label: p.name }));
  function selectProvider(next: boolean) {
    if (next === direct) return;
    const nextSize = next
      ? (legacyModelarkUpgrade[size] ?? (modelarkSizes.includes(size) ? size : "1536x1536"))
      : (veniceSizes.includes(size) ? size : "1024x1024");
    onChange({ ...form, direct: next, arkKey: "", keyFrom: next && !configured ? (sharedKeys[0]?.value ?? "") : keyFrom, size: nextSize });
  }
  return (
    <>
      <div role="group" aria-label="Illustration provider" className="space-y-1.5">
        <p className="text-[13px] font-medium">Illustration provider</p>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-bg p-1 text-[13px]">
          {[name.trim() || "Chat provider", "ModelArk"].map((label, index) => (
            <button type="button" key={index} aria-pressed={direct === (index === 1)}
              className={`truncate rounded-lg px-2 py-2 font-medium text-muted hover:text-text aria-pressed:bg-surface aria-pressed:text-accent aria-pressed:shadow-soft ${focusRing}`}
              onClick={() => selectProvider(index === 1)}>{label}</button>
          ))}
        </div>
      </div>
      {direct && sharedKeys.length > 0 && (
        <Field className="flex flex-col gap-1">
          <Label className="text-[13px] font-medium">ModelArk key</Label>
          <Select value={sharing ? keyFrom : ""} onChange={(value) => onChange({ ...form, keyFrom: value, arkKey: "" })}
            options={[...sharedKeys, { value: "", label: "Use a separate key" }]} />
        </Field>
      )}
      {direct && sharing ? (
        <p className="text-[12px] text-muted">{SEEDREAM_NOTE}</p>
      ) : direct ? (
        <TextField label="ModelArk API key" type="password" autoComplete="off" spellCheck={false}
          placeholder={configured ? "Saved · enter a new key to replace" : "Paste your BytePlus API key"}
          value={arkKey} onChange={(e) => onChange({ ...form, arkKey: e.target.value, keyFrom: "" })} error={error}
          description={SEEDREAM_NOTE} />
      ) : (
        <TextField label="Image model (optional)" error={error} value={model}
          onChange={(e) => onChange({ ...form, model: e.target.value })}
          placeholder="e.g. grok-imagine-image-2.0" spellCheck={false}
          description="Leave blank to hide the Illustrate button." />
      )}
      {(direct || model.trim()) && (
        <details className="rounded-xl border border-border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">Illustrations</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {(direct || venice) && (
              <SizeField form={form} onChange={onChange} sizes={direct ? modelarkSizeOptions : options(veniceSizes)} />
            )}
            {!direct && venice && (
              <Field className="flex flex-col gap-1">
                <Label className="text-[13px] font-medium">Moderation</Label>
                <Select value={moderation} onChange={(value) => onChange({ ...form, moderation: value as Profile["image_moderation"] })}
                  options={options(["low", "auto"])} />
              </Field>
            )}
            <BudgetField form={form} onChange={onChange} className={direct ? "" : "sm:col-span-2"} />
            <ConfirmField form={form} onChange={onChange} />
            <CheckboxField className="sm:col-span-2" label="Only when I ask"
              description="With Illustrate on, the chat model makes or changes a picture when you ask for it, not at every scenic moment."
              checked={form.onRequest} onChange={(value) => onChange({ ...form, onRequest: value })} />
            <Field className="flex flex-col gap-1">
              <Label className="text-[13px] font-medium">Scene writer</Label>
              <Select value={writers.some((w) => w.value === writer) ? writer : ""} onChange={(value) => onChange({ ...form, writer: value, writerModel: "" })}
                options={[{ value: "", label: "Automatic" }, ...writers]} />
            </Field>
            <TextField label="Writer model" value={writerModel} spellCheck={false} placeholder="Automatic"
              onChange={(e) => onChange({ ...form, writerModel: e.target.value })} />
            <p className="text-[12px] text-muted sm:col-span-2">
              Describes the picture for “Picture this scene” and receives the last few messages. Automatic uses venice-uncensored-1-2
              when you have a Venice provider, otherwise this one.
            </p>
          </div>
        </details>
      )}
    </>
  );
}
