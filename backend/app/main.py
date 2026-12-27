"""Ulto FastAPI proxy layer.

Exposes validated multimodal analysis and Mode B video keyframe extraction.
No images are persisted server-side. API keys live only in backend env vars.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware

from app.config import get_settings
from app.rate_limit import limiter
from app.routers import analyze, video

app = FastAPI(
    title="Ulto Proxy API",
    version="3.0.0",
    description=(
        "Backend proxy for Ulto. Records observed physical steps. "
        "Does not certify electrical safety, structural integrity, regulatory compliance, or repair correctness."
    ),
)

app.state.limiter = limiter
app.add_exception_handler(
    RateLimitExceeded,
    lambda request, exc: JSONResponse(
        status_code=429,
        content={"detail": "Rate limit exceeded. Maximum 20 analysis requests per minute per IP."},
    ),
)
app.add_middleware(SlowAPIMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

app.include_router(analyze.router)
app.include_router(video.router)


@app.get("/health", tags=["meta"])
async def health() -> dict[str, object]:
    settings = get_settings()
    return {
        "status": "ok",
        "use_mock_ai": settings.use_mock_ai,
        "gemini_configured": bool(settings.gemini_api_key),
        "model": settings.gemini_model,
    }


@app.middleware("http")
async def no_store_headers(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response
