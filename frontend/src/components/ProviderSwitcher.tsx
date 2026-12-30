import { Popover, PopoverButton, PopoverPanel } from "@headlessui/react";
import { useEffect, useState } from "react";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useChat, useSetChatModel } from "../hooks/useChats";
import { useProfileActions, useProfiles } from "../hooks/useProfiles";
import { useSwitchChatProfile } from "../hooks/useStory";
import { modelBody, overrideModel, shownModel, showDefaultItem } from "../lib/chatModel";
import { effectiveProfile, profileLabel } from "../lib/providers";
import type { ChatModelBody, Profile } from "../types";
import { InlineModelPicker } from "./ModelPicker";
import { ChevronDownIcon, ImageIcon, VideoIcon } from "./icons";
import { BottomSheet } from "./ui/BottomSheet";
import { Button } from "./ui";
import { focusRing } from "./ui/styles";

interface Props {
  // The open chat; null means a blank chat, where the picker sets the default for new chats.
  chatId: string | null;
  // A blank chat's unsent model pick, held by the parent and sent with the first message.
  pendingModel: ChatModelBody | null;
  onPendingModel: (pick: ChatModelBody | null) => void;
  onManage: () => void;
  // "down" opens beneath the centred blank-chat composer; "up" opens above a bottom-docked composer.
  placement?: "up" | "down";
}

const IMAGE_ONLY = "Each message becomes a picture. Switch to another provider to chat.";
const VIDEO_ONLY = "Each message becomes a video. Switch to another provider to chat.";

function ProviderPills({
  profiles,
  activeId,
  ariaLabel,
  onSelect,
}: {
  profiles: readonly Profile[];
  activeId: string;
  ariaLabel: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
      {profiles.map((p) => {
        const selected = p.id === activeId;
        return (
          <button
            key={p.id}
            type="button"
            aria-pressed={selected}
            onClick={() => !selected && onSelect(p.id)}
            className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] transition-colors max-[720px]:min-h-9 max-[720px]:px-3 max-[720px]:text-[13px] ${
              selected
                ? "border-accent/50 bg-accent/15 font-medium text-accent"
                : "border-border bg-bg/70 text-muted hover:bg-bubble hover:text-text"
            } ${focusRing}`}
          >
            {p.image_only && <ImageIcon size={12} className="flex-none opacity-80" />}
            {p.video_only && <VideoIcon size={12} className="flex-none opacity-80" />}
            <span className="truncate">{profileLabel(p)}</span>
          </button>
        );
      })}
    </div>
  );
}

export function ProviderSwitcher({ chatId, pendingModel, onPendingModel, onManage, placement = "up" }: Props) {
  const { data } = useProfiles();
  const chat = useChat(chatId).data;
  const actions = useProfileActions();
  const chatSwitch = useSwitchChatProfile(chat);
  const setModel = useSetChatModel();
  const phone = useMediaQuery("(max-width: 720px)");
  const [sheetOpen, setSheetOpen] = useState(false);
  // One mutation serves every chat, so a failed pick must not follow you to the next one.
  const resetModelError = setModel.reset;
  useEffect(() => resetModelError(), [chatId, resetModelError]);
  if (!data) return null;

  const { profile: active, fellBack } = effectiveProfile(data, chatId ? chat?.profile_id : null);

  if (!active) {
    return (
      <Button variant="bare" onClick={onManage} className="inline-flex h-8 items-center rounded-full px-3 text-[13px] font-medium text-accent hover:bg-accent/10">
        Add a provider
      </Button>
    );
  }

  const change = (id: string) => {
    if (chatId) chatSwitch.switchTo(id);
    else {
      // The pick was made against the old provider's model list.
      onPendingModel(null);
      void actions.activate(id);
    }
  };

  const blank = chatId === null;
  const override = overrideModel(chat?.model, pendingModel, blank);
  const pick = (model: string | null, windows: Readonly<Record<string, number>>) => {
    const body = modelBody(model, windows);
    if (chatId === null) return onPendingModel(model === null ? null : body);
    return setModel.mutateAsync({ id: chatId, body });
  };

  const modelProps = {
    heading: blank ? "Model for the next chat" : "Model for this chat",
    current: shownModel({ chatModel: chat?.model, pending: pendingModel, profileModel: active.model, blank }),
    defaultModel: active.model,
    showDefault: showDefaultItem(override),
    profileId: active.id,
    saveError: setModel.error?.message ?? null,
    onPickWithWindows: pick,
    onManage,
  };
  const mediaOnly = active.image_only || active.video_only;
  const triggerLabel = mediaOnly ? profileLabel(active) : modelProps.current;
  const ariaDetail = active.image_only ? "Images only" : active.video_only ? "Videos only" : modelProps.current;
  const providerAria = chatId ? "Provider for this chat" : "Provider for new chats";
  const multipleProviders = data.profiles.length > 1;
  const disabled = chatId !== null && !chat;
  const buttonTitle = active.managed
    ? "Fixed during the free trial"
    : active.image_only
      ? IMAGE_ONLY
      : active.video_only
        ? VIDEO_ONLY
        : "Choose the model for this chat";

  const renderBody = (close: () => void) => (
    <>
      <div className="border-b border-border/70 px-3 py-2.5">
        {fellBack && <p className="mb-2 text-[12px] text-muted">This chat&apos;s provider was removed. Using the default provider.</p>}
        {chatSwitch.error && (
          <p role="alert" className="mb-2 text-[12px] text-warn-bar">
            {chatSwitch.error.message}
          </p>
        )}
        {multipleProviders ? (
          <div>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">Provider</p>
            <ProviderPills profiles={data.profiles} activeId={active.id} ariaLabel={providerAria} onSelect={change} />
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 text-[12px] text-muted">
            <span className="truncate font-medium text-text">{profileLabel(active)}</span>
            {active.managed && <span className="flex-none rounded-full bg-bubble px-2 py-0.5 text-[11px]">Trial</span>}
          </div>
        )}
      </div>
      {active.managed ? (
        <div className="space-y-2 p-3 text-[13px] text-muted">
          <p>The free trial uses {active.model}. You can pick a model once you add your own provider.</p>
          <button
            type="button"
            onClick={() => {
              close();
              onManage();
            }}
            className={`text-[13px] font-medium text-accent hover:underline ${focusRing} rounded`}
          >
            Provider settings…
          </button>
        </div>
      ) : active.image_only || active.video_only ? (
        <div className="space-y-2 p-3 text-[13px] text-muted">
          <p>{active.image_only ? IMAGE_ONLY : VIDEO_ONLY}</p>
          <button
            type="button"
            onClick={() => {
              close();
              onManage();
            }}
            className={`text-[13px] font-medium text-accent hover:underline ${focusRing} rounded`}
          >
            Provider settings…
          </button>
        </div>
      ) : (
        <InlineModelPicker
          key={active.id}
          {...modelProps}
          onManage={() => {
            close();
            onManage();
          }}
          onDone={close}
        />
      )}
    </>
  );

  // On phones, a compact thumb-zone pill above the composer opens the unified bottom sheet.
  if (phone) {
    return (
      <>
        <button
          type="button"
          disabled={disabled}
          aria-label={`Provider and model: ${profileLabel(active)}, ${ariaDetail}`}
          onClick={() => setSheetOpen(true)}
          // The pill is visually compact, so the pseudo-element extends the tap target to 44px.
          className={`relative inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/80 bg-surface px-2.5 py-1 text-xs text-muted shadow-soft after:absolute after:-inset-x-1 after:-inset-y-2 after:content-[''] hover:text-text disabled:opacity-60 ${focusRing}`}
        >
          {active.image_only && <ImageIcon size={12} className="flex-none opacity-75" />}
          {active.video_only && <VideoIcon size={12} className="flex-none opacity-75" />}
          <span className="truncate font-medium text-text">{triggerLabel}</span>
          <ChevronDownIcon width={12} height={12} aria-hidden="true" className="flex-none opacity-75" />
        </button>
        <BottomSheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="Provider and model">
          <div className="-mx-4 -mb-2 text-muted">{renderBody(() => setSheetOpen(false))}</div>
        </BottomSheet>
      </>
    );
  }

  return (
    <Popover className="relative min-w-0">
      <PopoverButton
        disabled={disabled}
        title={buttonTitle}
        aria-label={`Provider and model: ${profileLabel(active)}, ${ariaDetail}`}
        className={`group inline-flex h-8 min-w-0 max-w-[min(16rem,100%)] items-center gap-1.5 rounded-full px-2.5 text-[13px] text-muted transition-colors hover:bg-bubble hover:text-text data-[open]:bg-bubble data-[open]:text-text disabled:opacity-60 ${focusRing}`}
      >
        {active.image_only && <ImageIcon size={14} className="flex-none opacity-75" />}
        {active.video_only && <VideoIcon size={14} className="flex-none opacity-75" />}
        <span className="truncate font-medium text-text/90 group-hover:text-text group-data-[open]:text-text">{triggerLabel}</span>
        <ChevronDownIcon
          width={14}
          height={14}
          aria-hidden="true"
          className="flex-none opacity-70 transition-transform duration-150 motion-reduce:transition-none group-data-[open]:rotate-180"
        />
      </PopoverButton>
      <PopoverPanel
        className={`absolute right-0 z-30 w-[min(23rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-border/90 bg-surface text-left shadow-lift ${
          placement === "down" ? "top-full mt-2" : "bottom-full mb-2"
        }`}
      >
        {({ close }) => renderBody(close)}
      </PopoverPanel>
    </Popover>
  );
}
