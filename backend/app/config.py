"""Application settings for the Ulto FastAPI proxy.

All values come from environment variables. API keys live only here on the
backend and are never exposed to the client bundle.
"""

from __future__ import annotations

import json
import os


def _env_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _env_list(name: str, default: list[str]) -> list[str]:
    raw = os.getenv(name)
    if not raw:
        return default
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return [item.strip() for item in raw.split(",") if item.strip()]
    if isinstance(parsed, list):
        return [str(item) for item in parsed]
    return default


class Settings:
    """Runtime settings read from the environment on every access."""

    def __init__(self) -> None:
        self.use_mock_ai: bool = _env_bool("USE_MOCK_AI", True)
        self.gemini_api_key: str | None = os.getenv("GEMINI_API_KEY") or None
        self.gemini_model: str = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
        self.analyze_rate_limit: str = os.getenv("ANALYZE_RATE_LIMIT", "20/minute")
        self.cors_origins: list[str] = _env_list(
            "CORS_ORIGINS",
            ["http://localhost:5173", "http://127.0.0.1:5173"],
        )
        self.analyze_timeout_seconds: float = 15.0
        self.max_image_bytes: int = 2 * 1024 * 1024
        self.max_video_bytes: int = 200 * 1024 * 1024
        self.video_sample_fps: float = 2.0
        self.video_max_pairs: int = 40


def get_settings() -> Settings:
    return Settings()
