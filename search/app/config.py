"""Settings for the search service, read from environment variables."""

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict

from app.retrieval.router import Thresholds


class Settings(BaseSettings):
    # Local dev reads the root .env (then search/.env, which wins). In Docker, real env vars win.
    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")

    internal_api_key: str = "change-me-internal-key"
    data_dir: str = "data"

    # Router thresholds, chosen by `python -m app.eval.calibrate` on DocCascade's own test set.
    # The research values (24, 4, 3.5) were tuned on benchmarks with other score scales.
    router_tau_high: float = 60.0
    router_tau_gap: float = 1.0
    router_tau_idf: float = 3.5
    router_tau_coverage: float = 0.7

    @property
    def thresholds(self) -> Thresholds:
        return Thresholds(
            high=self.router_tau_high,
            gap=self.router_tau_gap,
            idf=self.router_tau_idf,
            coverage=self.router_tau_coverage,
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
