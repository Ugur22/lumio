import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from fastapi import Path as PathParam
from fastapi.responses import FileResponse

import images
import storage
from app import auth, runtime
from app.routes_chats import ChatId, CurrentUser, chat_gone
from models import (
    MAX_CHARACTER_IMAGES,
    Character,
    CharacterCreate,
    CharacterImage,
    CharacterImageAdd,
    CharacterUpdate,
    ChatCharactersUpdate,
)

router = APIRouter(dependencies=[Depends(auth.require_same_origin)])

CharacterId = Annotated[str, PathParam(pattern=r"^[0-9a-f]{32}$")]
CharImageId = Annotated[str, PathParam(pattern=r"^[0-9a-f]{32}$")]


def character_gone() -> HTTPException:
    return HTTPException(404, "Character not found")


def _copy_chat_images(chat_id: str, image_ids: list[str], character_id: str, owner: str) -> list[CharacterImage]:
    refs: list[CharacterImage] = []
    for image_id in dict.fromkeys(image_ids):
        try:
            source = runtime.db.find_image(chat_id, image_id, owner=owner)
        except storage.ChatNotFound:
            raise chat_gone()
        if source is None:
            raise HTTPException(404, "Source image not found in that chat.")
        copied = images.copy_chat_image_to_character(runtime.settings, chat_id, source, character_id)
        if copied is None:
            raise HTTPException(410, "That chat image is no longer stored on disk.")
        refs.append(copied)
    return refs


@router.get("/api/characters")
def list_characters(user: CurrentUser) -> list[Character]:
    return runtime.db.list_characters(owner=user.id)


@router.post("/api/characters", status_code=201)
def create_character(body: CharacterCreate, user: CurrentUser) -> Character:
    cid = uuid.uuid4().hex
    saved_refs: list[CharacterImage] = []
    try:
        if body.from_chat_id and body.from_image_ids:
            saved_refs.extend(_copy_chat_images(body.from_chat_id, body.from_image_ids, cid, user.id))
        if body.images:
            saved_refs.extend(images.save_character_images(runtime.settings, cid, body.images))
        return runtime.db.create_character(
            owner=user.id,
            name=body.name,
            appearance=body.appearance.strip(),
            notes=body.notes.strip(),
            image_refs=saved_refs,
            character_id=cid,
        )
    except storage.CharacterLimit as e:
        images.delete_character_dir(runtime.settings, cid)
        raise HTTPException(409, str(e))
    except storage.CharacterImageLimit as e:
        images.delete_character_dir(runtime.settings, cid)
        raise HTTPException(422, str(e))
    except BaseException:
        images.delete_character_dir(runtime.settings, cid)
        raise


@router.get("/api/characters/{character_id}")
def get_character(character_id: CharacterId, user: CurrentUser) -> Character:
    try:
        return runtime.db.get_character(character_id, owner=user.id)
    except storage.CharacterNotFound:
        raise character_gone()


@router.patch("/api/characters/{character_id}")
def update_character(character_id: CharacterId, body: CharacterUpdate, user: CurrentUser) -> Character:
    try:
        return runtime.db.update_character(
            character_id,
            owner=user.id,
            name=body.name,
            appearance=None if body.appearance is None else body.appearance.strip(),
            notes=None if body.notes is None else body.notes.strip(),
        )
    except storage.CharacterNotFound:
        raise character_gone()


@router.delete("/api/characters/{character_id}", status_code=204)
def delete_character(character_id: CharacterId, user: CurrentUser) -> None:
    try:
        runtime.db.delete_character(character_id, owner=user.id)
    except storage.CharacterNotFound:
        raise character_gone()
    images.delete_character_dir(runtime.settings, character_id)


@router.post("/api/characters/{character_id}/images")
def add_character_images(character_id: CharacterId, body: CharacterImageAdd, user: CurrentUser) -> Character:
    try:
        existing = runtime.db.get_character(character_id, owner=user.id)
    except storage.CharacterNotFound:
        raise character_gone()
    incoming = len(body.images) + len(dict.fromkeys(body.from_image_ids))
    if len(existing.images) + incoming > MAX_CHARACTER_IMAGES:
        raise HTTPException(422, f"A character can have at most {MAX_CHARACTER_IMAGES} reference images.")
    saved_refs: list[CharacterImage] = []
    try:
        if body.from_chat_id and body.from_image_ids:
            saved_refs.extend(_copy_chat_images(body.from_chat_id, body.from_image_ids, character_id, user.id))
        if body.images:
            saved_refs.extend(images.save_character_images(runtime.settings, character_id, body.images))
        return runtime.db.add_character_images(character_id, saved_refs, owner=user.id)
    except storage.CharacterNotFound:
        images.delete_character_images(runtime.settings, character_id, saved_refs)
        raise character_gone()
    except storage.CharacterImageLimit as e:
        images.delete_character_images(runtime.settings, character_id, saved_refs)
        raise HTTPException(422, str(e))
    except BaseException:
        images.delete_character_images(runtime.settings, character_id, saved_refs)
        raise


@router.delete("/api/characters/{character_id}/images/{image_id}")
def delete_character_image(character_id: CharacterId, image_id: CharImageId, user: CurrentUser) -> Character:
    try:
        updated, removed = runtime.db.delete_character_image(character_id, image_id, owner=user.id)
    except storage.CharacterNotFound:
        raise HTTPException(404, "Character image not found")
    images.delete_character_images(runtime.settings, character_id, [removed])
    return updated


@router.get("/api/characters/{character_id}/images/{image_id}")
def get_character_image(character_id: CharacterId, image_id: CharImageId, user: CurrentUser):
    ref = runtime.db.find_character_image(character_id, image_id, owner=user.id)
    if ref is None:
        raise HTTPException(404, "Character image not found")
    path = images.character_image_path(runtime.settings, character_id, ref)
    if not path.is_file():
        raise HTTPException(410, "Character image is no longer stored")
    return FileResponse(path, media_type=ref.media_type, headers={"Cache-Control": "private, max-age=3600"})


@router.get("/api/chats/{chat_id}/characters")
def get_chat_characters(chat_id: ChatId, user: CurrentUser) -> list[Character]:
    try:
        return runtime.db.get_chat_characters(chat_id, owner=user.id)
    except storage.ChatNotFound:
        raise chat_gone()


@router.put("/api/chats/{chat_id}/characters")
def set_chat_characters(chat_id: ChatId, body: ChatCharactersUpdate, user: CurrentUser) -> list[Character]:
    try:
        return runtime.db.set_chat_characters(chat_id, body.character_ids, owner=user.id)
    except storage.ChatNotFound:
        raise chat_gone()
    except storage.CharacterNotFound:
        raise character_gone()
    except storage.CharacterLimit as e:
        raise HTTPException(422, str(e))
