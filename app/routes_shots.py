from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from fastapi import Path as PathParam

import storage
from app import auth, runtime
from app.routes_chats import CurrentUser
from models import Shot, ShotCreate, ShotUpdate

router = APIRouter(dependencies=[Depends(auth.require_same_origin)])

ShotId = Annotated[str, PathParam(pattern=r"^[0-9a-f]{32}$")]


def shot_gone() -> HTTPException:
    return HTTPException(404, "Shot not found")


@router.get("/api/shots")
def list_shots(user: CurrentUser) -> list[Shot]:
    return runtime.db.list_shots(owner=user.id)


@router.post("/api/shots", status_code=201)
def create_shot(body: ShotCreate, user: CurrentUser) -> Shot:
    try:
        return runtime.db.create_shot(owner=user.id, name=body.name, text=body.text)
    except storage.ShotLimit as e:
        raise HTTPException(409, str(e))


@router.patch("/api/shots/{shot_id}")
def update_shot(shot_id: ShotId, body: ShotUpdate, user: CurrentUser) -> Shot:
    try:
        return runtime.db.update_shot(shot_id, owner=user.id, name=body.name, text=body.text)
    except storage.ShotNotFound:
        raise shot_gone()


@router.delete("/api/shots/{shot_id}", status_code=204)
def delete_shot(shot_id: ShotId, user: CurrentUser) -> None:
    try:
        runtime.db.delete_shot(shot_id, owner=user.id)
    except storage.ShotNotFound:
        raise shot_gone()
