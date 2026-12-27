"""Pytest fixtures: FastAPI TestClient in deterministic mock-AI mode."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.rate_limit import limiter

# Minimal JPEG-like payloads. The mock provider never decodes pixels, so these
# only need to pass MIME and size validation.
JPEG_A = b"\xff\xd8\xff\xe0" + b"\x00" * 256 + b"\xff\xd9"
JPEG_B = b"\xff\xd8\xff\xe0" + b"\x01" * 256 + b"\xff\xd9"


@pytest.fixture()
def mock_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("USE_MOCK_AI", "true")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)


@pytest.fixture()
def client(mock_env: None) -> Iterator[TestClient]:
    limiter.enabled = False
    with TestClient(app) as test_client:
        yield test_client
    limiter.enabled = True
