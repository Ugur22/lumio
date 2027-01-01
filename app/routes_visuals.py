from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi import Path as PathParam
from fastapi.responses import FileResponse
from openai import OpenAIError

import images
import storage
from app import after_shot, auth, characters, illustration, jobs, providers, runtime, scene, story
from app.logs import log
from app.routes_chats import ChatId, CurrentUser, SessionId, acquire_chat, chat_gone, load_chat
from models import (
    AcceptImage, CastUpdate, Chat, FailedImage, ImageData, ImageRef, MediaFilter, MediaKind, MediaLibraryPage,
    MediaSort, MediaStats, Profile, ProposedImage, SceneRequest, UserView, VisualBrief, Visuals, utcnow,
)

router = APIRouter(dependencies=[Depends(auth.require_same_origin)])

ImageId = Annotated[str, PathParam(pattern=r"^[0-9a-f]{32}$")]


@router.get("/api/media/stats")
def media_stats(user: CurrentUser) -> MediaStats:
    return runtime.db.media_stats(owner=user.id)


@router.get("/api/media")
def list_media(
    user: CurrentUser,
    kind: MediaFilter = "all",
    sort: MediaSort = "newest",
    q: Annotated[str, Query(max_length=200)] = "",
    limit: Annotated[int, Query(ge=1, le=200)] = 60,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> MediaLibraryPage:
    return runtime.db.list_media(owner=user.id, kind=kind, sort=sort, q=q, limit=limit, offset=offset)


@router.get("/api/chats/{chat_id}/visuals")
def get_visuals(chat_id: ChatId, user: CurrentUser, session: SessionId) -> Visuals:
    try:
        brief = runtime.db.get_visuals(chat_id, owner=user.id)
    except storage.ChatNotFound:
        raise chat_gone()
    return illustration.session(chat_id, session).view(brief)


@router.put("/api/chats/{chat_id}/visuals")
def put_visuals(chat_id: ChatId, user: CurrentUser, session: SessionId, body: VisualBrief) -> Visuals:
    try:
        brief = runtime.db.save_visuals(chat_id, body, owner=user.id)
    except storage.ChatNotFound:
        raise chat_gone()
    return illustration.session(chat_id, session).view(brief)


@router.put("/api/chats/{chat_id}/visuals/cast/{name}")
def put_cast(chat_id: ChatId, user: CurrentUser, session: SessionId, name: str, body: CastUpdate) -> Visuals:
    try:
        patch = VisualBrief(cast={name: body.appearance})
        brief = runtime.db.save_visuals(chat_id, patch, owner=user.id, merge_cast=True)
    except storage.ChatNotFound:
        raise chat_gone()
    except ValueError:
        raise HTTPException(422, "Use a name of 1–100 characters and up to 200 cast members.")
    return illustration.session(chat_id, session).view(brief)


def find_placeholder(chat: Chat, field: str, image_id: str) -> tuple[int, FailedImage | ProposedImage]:
    match = next(((i, p) for i, m in enumerate(chat.messages) for p in getattr(m, field) if p.id == image_id), None)
    if not match:
        raise HTTPException(404, "This illustration is no longer waiting. Reload the chat.")
    return match


@contextmanager
def chat_edit(chat_id: str, user: UserView) -> Iterator[storage.Lease]:
    lease = acquire_chat(chat_id, user)
    try:
        yield lease
    except storage.ChatNotFound:
        raise chat_gone()
    except storage.LeaseLost:
        raise HTTPException(409, "Another request took over this chat.")
    finally:
        lease.release()


def picture_profile(chat: Chat, user: UserView) -> Profile:
    profile = providers.profile_for(chat, user)
    if not profile.image_model or providers.is_trial(profile):
        raise HTTPException(409, f"{profile.name} has no image model. Set one in Providers.")
    return profile


def require_editable(profile: Profile, chat: Chat, picture_ids: str | list[str]) -> None:
    illustration.require_edits(profile)
    known = {ref.id for ref in story.pictures(chat)}
    ids = [picture_ids] if isinstance(picture_ids, str) else picture_ids
    if any(pid not in known for pid in ids):
        raise HTTPException(404, "The picture to change is no longer in this chat.")


def illustrator(chat_id: str, profile: Profile, user: UserView, session: str, brief: VisualBrief) -> illustration.Illustrator:
    client, key = illustration.chat_client(profile, user)
    return illustration.Illustrator.for_chat(client, profile, key, user, brief, chat_id, session)


def store_result(lease: storage.Lease, seq: int, image_id: str, result: ImageData | FailedImage | None, prompt: str,
                 worker: illustration.Illustrator, offer: ProposedImage | None = None, character_ids: list[str] | None = None) -> Chat:
    if isinstance(result, ImageData):
        extra = {}
        if offer:
            extra = {
                "scene": offer.scene,
                "edit_of": offer.edit_of,
                "edit_sources": offer.edit_sources,
                "character_ids": offer.character_ids if character_ids is None else character_ids,
                "created": utcnow(),
            }
        result = images.save_images(runtime.settings, lease.chat_id, [result])[0].model_copy(
            update={"prompt": prompt, "model": worker.profile.image_model, "size": illustration.sent_size(worker.profile)} | extra
        )
    budget = worker.profile.image_budget
    try:
        note = worker.usage.note(budget)
        saved = runtime.db.replace_placeholder(lease, seq, image_id, result, note)
    except BaseException:
        if isinstance(result, ImageRef):
            images.delete_images(runtime.settings, lease.chat_id, [result])
        raise
    if note:
        worker.usage.notified = budget
    return saved


@router.post("/api/chats/{chat_id}/images/{image_id}/retry")
def retry_image(chat_id: ChatId, image_id: ImageId, user: CurrentUser, session: SessionId, propose: bool = False) -> Chat:
    """Generates the provider's suggested prompt, or with `propose` puts it back as a priced proposal first."""
    with chat_edit(chat_id, user) as lease:
        chat = load_chat(chat_id, user)
        seq, failure = find_placeholder(chat, "failed_images", image_id)
        profile = providers.profile_for(chat, user)
        if (not profile.image_model or profile.id != failure.profile_id or providers.is_trial(profile)
                or profile.image_provider != failure.image_provider):
            raise HTTPException(409, "Select the original illustration provider to retry.")
        if not failure.suggested_prompt:
            raise HTTPException(422, "There is no suggested prompt.")
        worker = illustrator(chat_id, profile, user, session, VisualBrief())
        if propose:
            worker.usage.require_room(profile.image_budget)
            quote = illustration.proposal(profile, worker.key, failure.suggested_prompt, suggested=True)
            return runtime.db.replace_placeholder(lease, seq, image_id, quote)
        result = worker.generate(failure.suggested_prompt, suggested=True)
        if result is None and not worker.usage.note(profile.image_budget):
            raise HTTPException(409, illustration.BUDGET_REACHED)
        return store_result(lease, seq, image_id, result, failure.prompt, worker)


def failure_text(failure: FailedImage) -> str:
    parts = [f"Illustration failed{f' ({failure.status})' if failure.status else ''}: {failure.detail}"]
    if failure.credits_refunded is not None:
        parts.append("Credits refunded." if failure.credits_refunded else "Credits were not refunded.")
    if failure.recommended_model:
        parts.append(f"The provider suggests the image model {failure.recommended_model}; you can change it in Providers.")
    return " ".join(parts)


@router.post("/api/chats/{chat_id}/images/{image_id}/generate")
def generate_image(chat_id: ChatId, image_id: ImageId, body: AcceptImage, user: CurrentUser, session: SessionId) -> Chat:
    """Generates a proposed illustration at the price the user accepted. If anything they were shown has changed, the card
    is updated and a 409 asks them again. A plain failure leaves the card in place, so it can be tried once more."""
    with chat_edit(chat_id, user) as lease:
        chat = load_chat(chat_id, user)
        seq, offer = find_placeholder(chat, "proposed_images", image_id)
        profile = picture_profile(chat, user)
        sources = illustration.source_ids(offer.edit_of, offer.edit_sources)
        if sources:
            illustration.require_edits(profile)
        worker = illustrator(chat_id, profile, user, session, runtime.db.get_visuals(chat_id, owner=user.id))
        offer_chars = runtime.db.get_characters_by_ids(offer.character_ids, owner=user.id) if offer.character_ids else []
        quoted = after_shot.with_offered_size(profile, worker.key, offer.size) if sources else profile
        current = illustration.proposal(quoted, worker.key, offer.prompt, offer.suggested, offer.edit_of, sources, chars=offer_chars).model_copy(
            update={"id": offer.id, "note": offer.note, "scene": offer.scene})
        if current.price is None and offer.price is not None and illustration.catalog(profile, worker.key) is None:
            raise HTTPException(503, "Could not check the current price. Nothing was generated; try again in a moment.")
        # A card from before there were sizes or edit_sources stays valid as it is.
        compat = offer.model_copy(update={"edit_sources": sources} if not offer.edit_sources and sources else {})
        changed = current != compat and current.model_copy(update={"sizes": []}) != compat
        if changed:
            runtime.db.replace_placeholder(lease, seq, image_id, current)
        chosen_chars = (
            runtime.db.get_characters_by_ids(body.character_ids, owner=user.id)
            if body.character_ids is not None
            else offer_chars
        )
        priced_offer = (
            illustration.proposal(quoted, worker.key, offer.prompt, offer.suggested, offer.edit_of, sources, chars=chosen_chars)
            if body.character_ids is not None and [c.id for c in chosen_chars] != offer.character_ids
            else offer
        )
        prices = {priced_offer.size: priced_offer.price} | {s.size: s.price for s in priced_offer.sizes}
        size = body.size or offer.size
        if not changed and size not in prices:
            raise HTTPException(422, "This shape is not available for this picture. Choose another one.")
        if changed or body.price != prices[size]:
            raise HTTPException(409, "The price or image model changed. Check the card and generate again.")
        prompt = offer.prompt if body.prompt is None else story.prompt_line(body.prompt)
        if not prompt:
            raise HTTPException(422, "Describe the picture first.")
        if len(prompt) > offer.max_chars:
            raise HTTPException(422, f"{offer.model} takes at most {offer.max_chars:,} characters. Shorten the description.")
        worker.profile = profile.model_copy(update={"image_size": size})
        result = worker.generate(prompt, offer.edit_of, suggested=offer.suggested, edit_sources=sources, active_characters=chosen_chars)
        if result is None:
            raise HTTPException(409, illustration.BUDGET_REACHED)
        # A picture that is or may be paid for replaces its card, so its link or task id stays and Generate cannot bill it twice.
        paid = profile.image_provider == "beatapi" and isinstance(result, FailedImage) and (result.credits_refunded is False or result.status == 504)
        if isinstance(result, FailedImage) and not result.suggested_prompt and not paid:
            raise HTTPException(502, failure_text(result))
        return store_result(lease, seq, image_id, result, prompt, worker, offer, character_ids=[c.id for c in chosen_chars])


def write_description(profile: Profile, user: UserView, text: str) -> str | None:
    writer = scene.writer_for(profile, user)
    try:
        return scene.write_brief(providers.get_client(writer, user), writer.model, text)
    except scene.SceneDeclined as e:
        raise HTTPException(422, str(e))
    except OpenAIError as e:
        reason = providers.client_error(e, providers.profile_key(writer, user))
        raise HTTPException(502, f"{writer.name} could not write the description: {reason}")


OWN_WORDS = ("The writer model gave no usable description, so this is taken from your own message. Edit it before you generate, "
             "or choose another Scene writer in Providers.")


def redone_picture(pictures: list[ImageRef], prompt: str, sources: list[str]) -> ImageRef | None:
    return next((r for r in pictures if r.prompt and story.prompt_line(r.prompt) == prompt
                 and (not sources or illustration.source_ids(r.edit_of, r.edit_sources) == sources)), None)


@router.post("/api/chats/{chat_id}/scene")
def picture_scene(chat_id: ChatId, body: SceneRequest, user: CurrentUser, session: SessionId) -> Chat:
    """Adds a priced proposal for a reply already in the chat. Its description comes from the scene writer, not the chat model."""
    with chat_edit(chat_id, user) as lease:
        chat = load_chat(chat_id, user)
        if body.seq >= len(chat.messages) or chat.messages[body.seq].role != "assistant":
            raise HTTPException(404, "This reply is no longer in the chat. Reload it.")
        profile = picture_profile(chat, user)
        prompt, note = story.prompt_line(body.prompt or ""), None
        requested = illustration.source_ids(body.edit_of, body.edit_sources)
        repeated = redone_picture(chat.messages[body.seq].images, prompt, requested) if prompt else None
        sources = requested or (illustration.source_ids(repeated.edit_of, repeated.edit_sources) if repeated else [])
        if sources:
            require_editable(profile, chat, sources)
        is_after = len(sources) == 1 and not repeated
        before = next((ref for ref in story.pictures(chat) if ref.id == sources[0]), None) if is_after else None
        worker = illustrator(chat_id, profile, user, session, VisualBrief())
        worker.usage.require_room(profile.image_budget)
        if not prompt:
            if sources:
                raise HTTPException(422, "Say what to change first.")
            prompt = write_description(profile, user, scene.scene_text(chat, body.seq))
            if not prompt:
                prompt, note = scene.own_words(chat, body.seq), OWN_WORDS
        if not prompt:
            raise HTTPException(422, "There is nothing to picture in this reply.")
        if body.character_ids is not None:
            selected_chars = runtime.db.get_characters_by_ids(body.character_ids, owner=user.id)
        else:
            # A character picked on one message is remembered only by the picture made from it.
            origin = repeated or before
            kept = runtime.db.get_characters_by_ids(origin.character_ids, owner=user.id) if origin and origin.character_ids else []
            pinned_chars = runtime.db.get_chat_characters(chat_id, owner=user.id)
            selected_chars = characters.select_for_directive(prompt, pinned_chars, kept, image_only=profile.image_only, is_edit=bool(sources))
        quoted = profile
        if before:
            quoted = after_shot.with_shape_of(profile, worker.key, before)
            prompt = after_shot.change_prompt(prompt)
        offer = illustration.proposal(quoted, worker.key, prompt[: illustration.PROMPT_LIMIT], edit_sources=sources, chars=selected_chars).model_copy(
            update={"note": note, "scene": repeated.scene if repeated else True})
        return runtime.db.add_proposal(lease, body.seq, offer)


@router.delete("/api/chats/{chat_id}/images/{image_id}/proposal")
def skip_image(chat_id: ChatId, image_id: ImageId, user: CurrentUser) -> Chat:
    with chat_edit(chat_id, user) as lease:
        seq, _ = find_placeholder(load_chat(chat_id, user), "proposed_images", image_id)
        return runtime.db.replace_placeholder(lease, seq, image_id, None, remove=True)


def delete_media(chat_id: str, kind: MediaKind, media_id: str, user: UserView) -> Chat:
    """Deletes a stored picture or video for good. Later edits made from it stay and keep naming an id that is gone."""
    with chat_edit(chat_id, user) as lease:
        chat, refs = runtime.db.delete_media(lease, kind, media_id)
        if not refs:
            raise HTTPException(404, f"This {'picture' if kind == 'image' else 'video'} is no longer in the chat.")
        try:
            (images.delete_images if kind == "image" else images.delete_videos)(runtime.settings, chat_id, refs)
        except OSError:
            # The record is already gone, so an error here would report a deletion that did happen as failed.
            log.warning("Could not remove the file of deleted %s %s in chat %s", kind, media_id, chat_id)
        return chat


@router.delete("/api/chats/{chat_id}/images/{image_id}")
def delete_image(chat_id: ChatId, image_id: ImageId, user: CurrentUser) -> Chat:
    return delete_media(chat_id, "image", image_id, user)


@router.get("/api/chats/{chat_id}/images/{image_id}")
def get_image(chat_id: ChatId, image_id: ImageId, user: CurrentUser):
    try:
        ref = runtime.db.find_image(chat_id, image_id, owner=user.id)
    except storage.ChatNotFound:
        raise chat_gone()
    if ref is not None:
        path = images.image_path(runtime.settings, chat_id, ref)
        if not path.exists():
            raise HTTPException(410, "This image has expired")
    else:
        # Announced by a reply that is still being written (or not yet saved): `find_image` only knows saved messages.
        job = jobs.find(chat_id, user.id)
        ref = job.image(image_id) if job else None
        path = images.image_path(runtime.settings, chat_id, ref) if ref else None
        if path is None or not path.exists():  # a failed or stopped turn has deleted its files
            raise HTTPException(404, "Image not found")
    return FileResponse(path, media_type=ref.media_type, headers={"Cache-Control": "private, max-age=3600"})
