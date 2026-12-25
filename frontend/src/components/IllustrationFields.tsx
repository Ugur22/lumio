import { Field, Label } from "@headlessui/react";
import { useProfiles } from "../hooks/useProfiles";
import type { illustrationForm } from "../lib/providers";
import type { Profile } from "../types";
import { CheckboxField, Select, TextField, focusRing } from "./ui";

const fixedSizes: Profile["image_size"][] = ["1024x1024", "1536x1024", "1024x1536", "1792x1024", "1024x1792"];
const options = (values: string[]) => values.map((value) => ({ value, label: value }));

type Form = ReturnType<typeof illustrationForm>;
interface FormProps {
  form: Form;
  onChange: (form: Form) => void;
}

function SizeField({ form, onChange, sizes }: FormProps & { sizes: string[] }) {
  return (
    <Field className="flex flex-col gap-1">
      <Label className="text-[13px] font-medium">Image size</Label>
      <Select value={form.size} onChange={(value) => onChange({ ...form, size: value as Profile["image_size"] })} options={options(sizes)} />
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

// The settings of a provider without a chat model.
export function ImageOnlyFields(props: FormProps) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <p className="text-[13px] text-muted sm:col-span-2">
        Your message goes straight to Seedream 5.5 at BytePlus, about $0.02 per image. It draws only: it can&apos;t chat and doesn&apos;t
        see earlier messages, so describe the whole picture each time.
      </p>
      <SizeField {...props} sizes={fixedSizes} />
      <BudgetField {...props} />
      <ConfirmField {...props} />
    </div>
  );
}

const SEEDREAM_NOTE = "Seedream 5.5 · about $0.02 per new picture, $0.028 to change one. BytePlus receives the picture prompt with matching cast and style, and the picture being changed. Chat stays with your chat provider.";

interface Props extends FormProps {
  name: string;
  // Only Venice and ModelArk are sent a size, and only Venice a moderation level.
  venice: boolean;
  configured: boolean;
  error?: string;
}

export function IllustrationFields({ name, venice, configured, form, onChange, error }: Props) {
  const { direct, model, size, moderation, arkKey, keyFrom, writer, writerModel } = form;
  const profiles = useProfiles().data?.profiles ?? [];
  const sharedKeys = profiles.filter((p) => p.image_only).map((p) => ({ value: p.id, label: `Use the key of ${p.name}` }));
  const sharing = sharedKeys.some((k) => k.value === keyFrom);
  const writers = profiles.filter((p) => !p.managed && !p.image_only).map((p) => ({ value: p.id, label: p.name }));
  function selectProvider(next: boolean) {
    if (next === direct) return;
    // A Seedream provider that is already set up saves pasting its key again.
    onChange({ ...form, direct: next, arkKey: "", keyFrom: next && !configured ? (sharedKeys[0]?.value ?? "") : keyFrom, size: next && !fixedSizes.includes(size) ? "1024x1024" : size });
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
              <SizeField form={form} onChange={onChange} sizes={direct ? fixedSizes : ["auto", "256x256", "512x512", ...fixedSizes]} />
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
