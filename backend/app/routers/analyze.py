"""POST /api/v1/analyze-pair — validated multimodal analysis proxy."""

from __future__ import annotations

import time
from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, Request, Response, UploadFile, status

from app.config import get_settings
from app.rate_limit import limiter
from app.schemas.analysis import StepAnalysisResponse
from app.services import gemini_service
from app.services.mock_ai_service import MockAIService

router = APIRouter(prefix="/api/v1", tags=["analysis"])

ALLOWED_IMAGE_MIME: frozenset[str] = frozenset({"image/jpeg", "image/png", "image/webp"})


def _rate_limit_value() -> str:
    return get_settings().analyze_rate_limit


async def _read_validated_image(upload: UploadFile, field: str) -> tuple[bytes, str]:
    settings = get_settings()
    mime = (upload.content_type or "").lower().split(";")[0].strip()
    if mime not in ALLOWED_IMAGE_MIME:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"{field}: unsupported MIME type '{mime or 'unknown'}'. Allowed: image/jpeg, image/png, image/webp.",
        )
    data = await upload.read()
    if not data:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"{field}: empty image payload.",
        )
    if len(data) > settings.max_image_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"{field}: image exceeds {settings.max_image_bytes} bytes.",
        )
    return data, mime


@router.post(
    "/analyze-pair",
    response_model=StepAnalysisResponse,
    responses={
        413: {"description": "Image exceeds 2MB"},
        415: {"description": "Non-image payload"},
        429: {"description": "Rate limit exceeded (20 req/min/IP)"},
        502: {"description": "Upstream AI error or schema violation"},
        503: {"description": "AI provider not configured"},
    },
)
@limiter.limit(_rate_limit_value)
async def analyze_pair(
    request: Request,
    response: Response,
    before_image: Annotated[UploadFile, File(description="Before image (JPEG/PNG/WebP, max 2MB)")],
    after_image: Annotated[UploadFile, File(description="After image (JPEG/PNG/WebP, max 2MB)")],
    object_label: Annotated[str, Form(min_length=1, max_length=120)],
    step_number: Annotated[int, Form(ge=1, le=9999)],
    previous_steps_summary: Annotated[str, Form(max_length=600)] = "",
) -> StepAnalysisResponse:
    settings = get_settings()
    started = time.perf_counter()

    # Images stay in memory only. Nothing is written to the server file system.
    before_bytes, before_mime = await _read_validated_image(before_image, "before_image")
    after_bytes, after_mime = await _read_validated_image(after_image, "after_image")

    tokens_in = 0
    tokens_out = 0
    try:
        if settings.use_mock_ai:
            analysis = MockAIService.generate_step_analysis(step_number, object_label)
        else:
            result = await gemini_service.analyze_pair(
                before_bytes=before_bytes,
                before_mime=before_mime,
                after_bytes=after_bytes,
                after_mime=after_mime,
                object_label=object_label,
                step_number=step_number,
                previous_steps_summary=previous_steps_summary,
                settings=settings,
            )
            analysis = result.analysis
            tokens_in = result.tokens_input
            tokens_out = result.tokens_output
    except gemini_service.AIProviderNotConfigured as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except (gemini_service.AIProviderError, gemini_service.AIValidationError) as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

    elapsed_ms = int((time.perf_counter() - started) * 1000)
    response.headers["X-Ulto-Latency-Ms"] = str(elapsed_ms)
    response.headers["X-Ulto-Model"] = analysis.model_used
    response.headers["X-Ulto-Mock"] = "true" if analysis.is_mock else "false"
    response.headers["X-Ulto-Tokens-Input"] = str(tokens_in)
    response.headers["X-Ulto-Tokens-Output"] = str(tokens_out)
    return analysis

