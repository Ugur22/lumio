"""Models of accounts: users, sign-in, invites and the free trial. Re-exported by models.py."""

from typing import Annotated, Literal

from pydantic import BeforeValidator, Field, SecretStr, StringConstraints

from api_model import ApiModel


def _lower(value):
    return value.lower() if isinstance(value, str) else value


# Stored lowercased; uniqueness is case-insensitive.
Username = Annotated[str, BeforeValidator(_lower), StringConstraints(pattern=r"^[a-z0-9_-]{3,32}$")]
Password = Annotated[SecretStr, Field(min_length=10, max_length=128)]


class UserView(ApiModel):
    id: str
    username: str
    is_admin: bool


# Without a deployment (local dev, main.py, tests) there is one fixed user and no login.
LOCAL_USER = UserView(id="local", username="local", is_admin=True)


class RegisterBody(ApiModel):
    username: Username
    password: Password
    invite: SecretStr = Field(min_length=1, max_length=256)


class InviteCreate(ApiModel):
    kind: Literal["trial", "account"]
    note: str | None = Field(default=None, max_length=80)


class InviteCreated(ApiModel):
    id: str
    code: str  # returned only here: just its hash is stored
    kind: Literal["trial", "account"]
    note: str | None
    created: str
    expires: str


class InviteItem(ApiModel):
    id: str
    kind: Literal["trial", "account"]
    note: str | None
    created: str
    expires: str
    status: Literal["unused", "used", "expired", "revoked"]
    used_at: str | None


class InviteCheckBody(ApiModel):
    invite: SecretStr = Field(min_length=1, max_length=256)


class InviteCheck(ApiModel):
    valid: bool
    kind: Literal["trial", "account"] | None = None
    reason: Literal["used", "expired", "revoked", "unknown"] | None = None


class LoginBody(ApiModel):
    # No format rules here: a malformed name must fail like a wrong one, not with a different status.
    username: Annotated[str, BeforeValidator(_lower), Field(min_length=1, max_length=128)]
    password: SecretStr = Field(min_length=1, max_length=1024)


class TokenLogin(ApiModel):
    token: str
    user: UserView


class ExchangeBody(ApiModel):
    # No length rules here: any bad code or verifier must fail with the one generic 400, not a validation error.
    code: str
    verifier: str


class PasswordChange(ApiModel):
    current_password: SecretStr = Field(min_length=1, max_length=1024)
    new_password: Password


class TrialStatus(ApiModel):
    enrolled: bool
    limit: int
    used: int
    remaining: int
    # Used up, or the operator switched trials off: either way the user's own provider is what is left.
    ended: bool
