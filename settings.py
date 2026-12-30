from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BASE_DIR / ".env", env_prefix="DOLPHINLLM_", extra="ignore"
    )

    api_key: str | None = None
    base_url: str = "https://api.dolphinllm.com/v1"
    model: str = "uncensored"
    data_dir: Path = BASE_DIR / "data" / "chats"
    # Where chats live. Unset, it sits next to the chat images; on a server point it at persistent storage
    # that a release (rsync into /opt/lumio) never replaces.
    db_file: Path | None = None
    profiles_file: Path = BASE_DIR / "profiles.json"
    # Set on a server: the hostname browsers use. It is also accepted by require_local_origin and
    # switches on the checks that stop a stored key being sent to a different base URL.
    public_host: str | None = None
    # Env DOLPHINLLM_ADMIN_USER. On a server (public_host set): the username that takes over chats saved before
    # accounts existed. It must already exist (python -m accounts create-user NAME --admin); needed only while
    # such chats exist, and the app refuses to start without it rather than leave them readable by anyone.
    admin_user: str | None = None
    # 0 disables automatic pruning so chat images stay until their chat is deleted; set a positive number on a server if needed.
    image_retention_days: int = Field(default=0, ge=0)

    # Free trial: new users sign in with Google or GitHub and get a few text-only replies on a key the operator owns.
    # Off unless every piece below is configured (see trial_enabled); open_signup is the kill switch.
    open_signup: bool = False
    trial_api_key: SecretStr | None = None  # never the same setting as api_key: that one belongs to the admin
    trial_base_url: str = "https://api.deepseek.com"
    trial_model: str = "deepseek-flash"
    trial_calls: int = Field(default=5, ge=1)
    trial_daily_calls: int = Field(default=150, ge=1)  # all trials together, per UTC day
    # The part of trial_daily_calls kept for users who sign up with a trial invite, so a flood of open sign-ups cannot use it up.
    trial_reserved_share: float = Field(default=0.7, ge=0, le=1)
    oauth_google_client_id: str | None = None
    oauth_google_client_secret: SecretStr | None = None
    oauth_github_client_id: str | None = None
    oauth_github_client_secret: SecretStr | None = None
    # Keys the HMACs that identify a person across account deletion; changing it forgets every earlier trial.
    oauth_pepper: SecretStr | None = None
    # Origin used to build the OAuth redirect URIs; defaults to https://<public_host>.
    public_base_url: str | None = None
    # Lets the native app's sign-in come back to an Expo Go address (exp://<host>/--/auth), which changes per network. For
    # testing only; the only redirect accepted when it is off is lumio://auth.
    oauth_app_dev_redirects: bool = False

    @property
    def deployed(self) -> bool:
        return self.public_host is not None

    def oauth_providers(self) -> list[str]:
        """Providers with both a client id and a secret."""
        found = []
        for name in ("google", "github"):
            if getattr(self, f"oauth_{name}_client_id") and getattr(self, f"oauth_{name}_client_secret"):
                found.append(name)
        return found

    @property
    def trial_enabled(self) -> bool:
        return bool(
            self.deployed and self.open_signup and self.trial_api_key and self.oauth_pepper and self.oauth_providers()
        )

    @property
    def reserved_calls(self) -> int:
        return round(self.trial_daily_calls * self.trial_reserved_share)

    @property
    def open_calls(self) -> int:
        return self.trial_daily_calls - self.reserved_calls

    # Sign-ups are tied to each pool's call cap so a rush ends at sign-up, with a clear message, not as a 503 on the first
    # message of an account that was just created. A pool smaller than one trial allows no sign-ups at all.
    @property
    def open_signup_limit(self) -> int:
        return self.open_calls // self.trial_calls

    @property
    def reserved_signup_limit(self) -> int:
        return self.reserved_calls // self.trial_calls

    def pool_calls(self, pool: str) -> int:
        return self.reserved_calls if pool == "reserved" else self.open_calls

    @property
    def origin(self) -> str:
        return (self.public_base_url or f"https://{self.public_host}").rstrip("/")

    @property
    def database(self) -> Path:
        return self.db_file or self.data_dir / "lumio.db"

    @property
    def images_dir(self) -> Path:
        return self.data_dir / "images"

    @property
    def characters_dir(self) -> Path:
        return self.data_dir / "characters"
