"""Settings for the search service, read from environment variables."""

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # Local dev reads the root .env (then search/.env, which wins). In Docker, real env vars win.
    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")

    internal_api_key: str = "change-me-internal-key"
    data_dir: str = "data"


@lru_cache
def get_settings() -> Settings:
    return Settings()
