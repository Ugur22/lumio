import { animated } from "@react-spring/web";
import { useMemo, useRef, useState } from "react";
import { ArchivedChatBar, ArchiveToast } from "./components/ArchivedChatBar";
import { ChatDialogs } from "./components/ChatDialogs";
import { ChatHeader } from "./components/ChatHeader";
import { ChatMediaContext } from "./components/ChatMediaContext";
import { CodeActionsContext } from "./components/CodeActionsContext";
import { ContextMeter } from "./components/ContextMeter";
import { Composer, type ComposerHandle } from "./components/Composer";
import { MessageList, QuickActions, Starters } from "./components/MessageList";
import { FlashNotice } from "./components/FlashNotice";
import { ProviderSwitcher } from "./components/ProviderSwitcher";
import { ReadyToast } from "./components/ReadyToast";
import { Sidebar } from "./components/Sidebar";
import type { StoryTab } from "./components/StoryDialog";
import { useChat, useChatContext, useChatList, useCreateChat, useDeleteChat, usePinChat, useRenameChat, useSetChatModel } from "./hooks/useChats";
import { useAppChrome } from "./hooks/useAppChrome";
import { useArchiveActions } from "./hooks/useArchiveActions";
import { useCharacterWorkspace } from "./hooks/useCharacterWorkspace";
import { useChatMediaViewer } from "./hooks/useChatMediaViewer";
import { useDockSpring } from "./hooks/useDockSpring";
import { useDrawerMotion } from "./hooks/useDrawerMotion";
import { useIllustrateToggle } from "./hooks/useIllustrateToggle";
import { useVideoToggle } from "./hooks/useVideoToggle";
import { useMediaQuery } from "./hooks/useMediaQuery";
import { useEmptyKind } from "./hooks/useEmptyKind";
import { useProfiles } from "./hooks/useProfiles";
import { useStreamingSend } from "./hooks/useStreamingSend";
import { useTrial } from "./hooks/useTrial";
import { useTheme } from "./hooks/useTheme";
import { useVisuals } from "./hooks/useVisuals";
import { useVisualViewport } from "./hooks/useVisualViewport";
import type { Attachment } from "./lib/images";
import type { VideoAttachment } from "./lib/videoUploads";
import { canTranscribe, effectiveProfile, takesReferences } from "./lib/providers";
import { effectiveVideoProvider, isVideoEnabled, supportsVideoReferences } from "./lib/videos";
import { referenceClipLimits } from "./lib/videoUploads";
import { pinChatToBottom } from "./lib/scrollMemory";
import { isManaged, sendBlocked } from "./lib/trial";
import { useCharacterPicks } from "./store/characterPicks";
import { readyLabelFor, useNotifications } from "./store/notifications";
import { isActiveStream, useStream } from "./store/stream";
import type { ChatModelBody, ChatSummary } from "./types";

export function App() {
  const { theme, toggle } = useTheme();
  const list = useChatList();
  const chats = list.data ?? [];

  // The app opens on a blank chat; an older chat only opens when picked from the drawer.
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [draftKey, setDraftKey] = useState("draft:0");
  const draftSeq = useRef(0);
  const currentIdRef = useRef<string | null>(null);
  currentIdRef.current = currentId;
  const draftKeyRef = useRef(draftKey);
  draftKeyRef.current = draftKey;
  const streamKey = currentId ?? draftKey;
  const chat = useChat(currentId);

  const [menuOpen, setMenuOpen] = useState(false);
  const [totalGalleryOpen, setTotalGalleryOpen] = useState(false);
  const [visualsOpen, setVisualsOpen] = useState(false);
  const illustrationToggle = useIllustrateToggle();
  const videoToggle = useVideoToggle();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [appSettingsOpen, setAppSettingsOpen] = useState(false);
  const [story, setStory] = useState<{ open: boolean; tab: StoryTab }>({ open: false, tab: "bible" });
  const [renaming, setRenaming] = useState<ChatSummary | null>(null);
  const [deleting, setDeleting] = useState<ChatSummary | null>(null);
  const composer = useRef<ComposerHandle>(null);
  // A blank chat's model pick; not persisted, it only lives until the chat exists.
  const [pendingModel, setPendingModel] = useState<ChatModelBody | null>(null);

  const pendingHere = useStream((s) => Boolean(s.streams[streamKey]?.pending));
  const sending = useStream((s) => isActiveStream(s.streams[streamKey]));
  const isArchived = Boolean(currentId && chat.data?.archived);
  // One Composer instance serves both layouts, so a draft survives the move to the bottom.
  const blank = !isArchived && !pendingHere && (currentId === null || (chat.isSuccess && chat.data.messages.length === 0));

  // On a phone the keyboard would cover a centred input, so focusing it docks the layout early.
  const phone = useMediaQuery("(max-width: 720px)");
  const [focused, setFocused] = useState(false);
  // Phones never centre: the input stays at the bottom like a messaging app, so focusing it moves nothing.
  const centered = blank && !phone && !(focused && window.matchMedia("(pointer: coarse)").matches);
  const { dock, tiles, tilesTop, fading, dockStyle } = useDockSpring(centered);

  useVisualViewport();
  const { unreadCount, dragStart, dragScroll } = useAppChrome(currentId, list.data, list.isSuccess);

  const create = useCreateChat();
  const pin = usePinChat();
  const rename = useRenameChat();
  const remove = useDeleteChat();
  // No provider and no trial: the onboarding shows, and nothing can be sent until one exists.
  const locked = useEmptyKind() !== null;
  const { send, stop } = useStreamingSend({
    blocked: locked,
    // Used up: the way forward is a provider of their own. Full for today needs nothing but the message.
    onTrialRefused: (failure) => failure.kind === "ended" && setSettingsOpen(true),
  });
  const profiles = useProfiles().data;
  const activeProfile = effectiveProfile(profiles, chat.data?.profile_id).profile;
  const trial = useTrial().data;
  const managed = isManaged(activeProfile);
  const imageOnly = activeProfile?.image_only ?? false;
  const videoOnly = activeProfile?.video_only ?? false;
  const canAttachVideo = supportsVideoReferences(activeProfile);
  const mediaOnly = imageOnly || videoOnly;
  const context = useChatContext(mediaOnly ? null : currentId);

  const visuals = useVisuals(currentId, visualsOpen);
  const setChatModel = useSetChatModel();
  const messages = useMemo(() => (currentId ? (chat.data?.messages ?? []) : []), [currentId, chat.data?.messages]);
  const charWs = useCharacterWorkspace(currentId, !locked && !managed);

  const select = (id: string | null) => {
    const store = useStream.getState();
    if (id !== currentId) {
      store.clearSettled(streamKey);
      setPendingModel(null);
      charWs.clearDraftPins();
    }
    if (currentId === null && !isActiveStream(store.streams[draftKey])) { store.drop(draftKey); useCharacterPicks.getState().dropChat(draftKey); }
    if (id === null) setDraftKey(`draft:${++draftSeq.current}`);
    setCurrentId(id);
    setMenuOpen(false);
    if (id === null) composer.current?.focus();
  };
  const media = useChatMediaViewer(currentId, messages, select);
  const chatMediaActions = useMemo(
    () => ({ ...media.chatActions, saveAsCharacter: managed ? undefined : charWs.openSaveCharacter }),
    [media.chatActions, managed, charWs.openSaveCharacter],
  );
  const archive = useArchiveActions(currentId, () => select(null));

  function onSend(
    content: string,
    attachments: Attachment[],
    web: boolean,
    illustrate: boolean,
    video = false,
    videoAttachments: VideoAttachment[] = [],
    characterIds: string[] = [],
  ) {
    // Starters and code actions send without passing the composer's own check.
    if (sendBlocked(trial, activeProfile)) return setSettingsOpen(true);
    if (locked || sending) return;
    const chatId = currentId;
    const draft = draftKey;
    const model = chatId === null ? (pendingModel ?? undefined) : undefined;
    const pinCharacterIds = chatId === null && charWs.draftPins.length > 0 ? charWs.draftPins : undefined;
    send(
      chatId,
      content,
      attachments,
      web,
      illustrate,
      (saved) => {
        if (chatId === null && currentIdRef.current === null && draftKeyRef.current === draft) setCurrentId(saved.id);
        if (chatId === null) setPendingModel((cur) => (cur === model ? null : cur));
        useNotifications.getState().notifyReady(saved.id, saved.title, readyLabelFor(saved));
      },
      model,
      activeProfile?.image_confirm,
      video,
      {
        draftKey: draft,
        ...(videoAttachments.length > 0 && { videoAttachments }),
        ...(characterIds.length > 0 && { characterIds }),
        ...(pinCharacterIds && { pinCharacterIds }),
        onCreated: (created) => {
          if (currentIdRef.current === null && draftKeyRef.current === draft) setCurrentId(created.id);
          setPendingModel((cur) => (cur === model ? null : cur));
          if (pinCharacterIds) charWs.clearDraftPins();
        },
        onDropped: (droppedId) => {
          if (currentIdRef.current === droppedId) {
            setCurrentId(null);
            setDraftKey(draft);
          } else {
            useStream.getState().drop(draft);
            useCharacterPicks.getState().dropChat(draft);
          }
        },
      },
    );
  }

  function openStory() { openPanel(() => setStory({ open: true, tab: "bible" })); }
  function openVisuals() { setMenuOpen(false); openPanel(() => setVisualsOpen(true)); }

  function openPanel(open: () => void) {
    if (currentId) return open();
    if (create.isPending) return;
    create.mutate(undefined, {
      onSuccess: (created) => {
        if (pendingModel) setChatModel.mutate({ id: created.id, body: pendingModel });
        select(created.id);
        open();
      },
    });
  }

  function confirmDelete(c: ChatSummary) {
    setDeleting(null);
    stop(c.id);
    useNotifications.getState().clearChat(c.id);
    remove.mutate(c.id, {
      onSuccess: () => {
        useStream.getState().drop(c.id);
        if (c.id === currentId) select(null);
      },
    });
  }

  const title = currentId ? (chat.data?.title ?? chats.find((c) => c.id === currentId)?.title ?? "") : "New chat";
  const loadError = list.error ?? chat.error ?? create.error;

  const { scrim, mainStyle } = useDrawerMotion(menuOpen, phone);

  return (
    <div className="app-root flex h-dvh w-full max-[720px]:fixed max-[720px]:inset-x-0 max-[720px]:top-[var(--vv-top,0px)] max-[720px]:h-[var(--vv-height,100dvh)] max-w-full overflow-x-hidden font-sans text-[15px] leading-[1.6] text-text">
      <Sidebar
        chats={chats}
        currentId={currentId}
        open={menuOpen}
        theme={theme}
        onNew={() => select(null)}
        onOpen={select}
        onPin={(c) => pin.mutate({ id: c.id, pinned: !c.pinned })}
        onRename={setRenaming}
        onArchive={archive.archiveChat}
        onDelete={setDeleting}
        onToggleTheme={toggle}
        onOpenChange={setMenuOpen}
        onGallery={locked ? undefined : () => { setMenuOpen(false); setTotalGalleryOpen(true); }}
        onCharacters={managed || locked ? undefined : () => { setMenuOpen(false); charWs.openCharacters(); }}
        onOpenSettings={() => { setMenuOpen(false); setSettingsOpen(true); }}
        onOpenAppSettings={() => { setMenuOpen(false); setAppSettingsOpen(true); }}
        archivedCount={archive.archivedCount}
      />
      <ChatDialogs
        currentId={currentId}
        activeProfile={activeProfile}
        bible={chat.data?.bible ?? ""}
        visuals={visuals.data}
        visualsError={visuals.error}
        visualsOpen={visualsOpen}
        onCloseVisuals={() => setVisualsOpen(false)}
        charactersOpen={charWs.charactersOpen}
        onOpenCharacters={charWs.openCharacters}
        onCloseCharacters={charWs.closeCharacters}
        pinnedCharacterIds={charWs.pinnedIds}
        onTogglePinCharacter={charWs.togglePin}
        savingCharacter={charWs.savingCharacter}
        onOpenSaveCharacter={charWs.openSaveCharacter}
        onCloseSaveCharacter={charWs.closeSaveCharacter}
        settingsOpen={settingsOpen}
        onCloseSettings={() => setSettingsOpen(false)}
        appSettingsOpen={appSettingsOpen}
        onCloseAppSettings={() => setAppSettingsOpen(false)}
        onOpenArchivedChat={select}
        onRestoreChat={(c) => archive.restoreChat(c.id)}
        onDeleteArchivedChat={setDeleting}
        renaming={renaming}
        onRenameSubmit={(id, nextTitle) => rename.mutate({ id, title: nextTitle })}
        onCancelRename={() => setRenaming(null)}
        deleting={deleting}
        onConfirmDelete={confirmDelete}
        onCancelDelete={() => setDeleting(null)}
        story={story}
        onCloseStory={() => setStory((s) => ({ ...s, open: false }))}
        totalGalleryOpen={totalGalleryOpen}
        onCloseTotalGallery={() => setTotalGalleryOpen(false)}
        media={media}
      />
      <animated.main
        style={mainStyle}
        className="relative flex min-w-0 flex-1 flex-col max-[720px]:overflow-hidden"
      >
        <ChatHeader
          title={title}
          archived={isArchived}
          unreadCount={unreadCount}
          mediaCount={media.items.length}
          galleryOpen={media.galleryOpen}
          showNoStyleHint={false}
          creatingChat={create.isPending}
          onOpenMenu={() => setMenuOpen(true)}
          onOpenGallery={() => media.setGalleryOpen((v) => !v)}
          onOpenStory={openStory}
          onOpenVisuals={openVisuals}
        />
        <FlashNotice onAddProvider={() => setSettingsOpen(true)} />
        <ReadyToast onOpen={(id) => { pinChatToBottom(id); select(id); }} />
        {loadError && (
          <div role="alert" className="px-5 py-2 text-warn-bar">
            Failed: {loadError.message}
          </div>
        )}
        <ChatMediaContext.Provider value={chatMediaActions}>
          <CodeActionsContext.Provider value={{ askAboutRun: (text) => onSend(text, [], false, false), busy: sending }}>
            <MessageList
              messages={messages}
              chatId={currentId}
              streamKey={streamKey}
              jumpTarget={media.jumpTarget}
              onManage={() => setSettingsOpen(true)}
            />
          </CodeActionsContext.Provider>
        </ChatMediaContext.Provider>
        <ContextMeter
          context={currentId && !(blank && phone) ? context.data : undefined}
          onSetWindow={() => setSettingsOpen(true)}
          onSummarize={managed ? undefined : () => setStory({ open: true, tab: "summary" })}
        />
        {blank && phone && !locked && !mediaOnly && (
          <QuickActions
            focused={focused}
            canAttach={activeProfile?.vision ?? false}
            canWeb={!managed}
            onStory={openStory}
            onScene={() => composer.current?.setText("Write a scene where ")}
            onWeb={() => composer.current?.enableWeb()}
            onAttach={() => composer.current?.openPicker()}
          />
        )}
        {isArchived && chat.data ? (
          <ArchivedChatBar chat={chat.data} pending={archive.isPending} onRestore={archive.restoreChat} onDelete={setDeleting} />
        ) : (
        <animated.div ref={dock} style={dockStyle} className="relative z-[8]" onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onTouchStart={dragStart} onTouchMove={dragScroll}>
          <Composer
            ref={composer}
            disabled={sending}
            vision={activeProfile?.vision ?? false}
            canIllustrate={Boolean(activeProfile?.image_model)}
            illustrationToggle={illustrationToggle}
            canVideo={Boolean(!managed && !mediaOnly && isVideoEnabled(activeProfile))}
            canAttachVideo={canAttachVideo}
            videoLimits={referenceClipLimits(effectiveVideoProvider(activeProfile))}
            videoToggle={videoToggle}
            managed={managed}
            imageOnly={imageOnly}
            videoOnly={videoOnly}
            locked={locked}
            voice={canTranscribe(profiles)}
            modelSwitcher={
              <ProviderSwitcher
                chatId={currentId}
                pendingModel={pendingModel}
                onPendingModel={setPendingModel}
                onManage={() => setSettingsOpen(true)}
                placement={centered ? "down" : "up"}
              />
            }
            chatKey={streamKey}
            chatId={currentId}
            popoverPlacement={centered ? "down" : "up"}
            characters={charWs.characters}
            pinnedCharacterIds={charWs.pinnedIds}
            onTogglePinCharacter={charWs.togglePin}
            onManageCharacters={charWs.openCharacters}
            locksFace={takesReferences(activeProfile?.image_provider)}
            trial={trial}
            onAddProvider={() => setSettingsOpen(true)}
            providerName={activeProfile?.name ?? null}
            onStop={() => stop(streamKey)}
            onSend={onSend}
          />
        </animated.div>
        )}
        <ArchiveToast notice={archive.notice} onUndo={archive.undoArchive} onDismiss={archive.dismissNotice} />
        {(centered || fading) && !locked && !mediaOnly && (
          <Starters
            ref={tiles}
            leavingAt={centered ? undefined : tilesTop.current}
            disabled={sending}
            onStory={openStory}
            onPick={(text, now) => (now ? onSend(text, [], false, false) : composer.current?.setText(text))}
          />
        )}
        {centered && <div className="flex-[1.2]" />}
        {scrim(
          (style, show) =>
            show && (
              <animated.div
                aria-hidden="true"
                style={style}
                onClick={() => setMenuOpen(false)}
                className="absolute inset-0 z-10 bg-black/20 min-[721px]:hidden"
              />
            ),
        )}
      </animated.main>
    </div>
  );
}
