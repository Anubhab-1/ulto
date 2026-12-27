"""Google GenAI (Gemini) multimodal analysis service.

Enforces the exact system instruction from the Master Specification, structured
JSON output, a 15-second timeout and one retry for transient failures.
Images are processed from memory only and are never written to disk.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Any, cast

from pydantic import ValidationError

from app.config import Settings, get_settings
from app.schemas.analysis import StepAnalysisResponse

SYSTEM_INSTRUCTION = (
    "You are a visual documentation assistant for a physical disassembly session. "
    "Compare Image A (before) and Image B (after). Report ONLY changes directly supported "
    "by visible pixel evidence. Never guess or infer hidden internal components, exact screw "
    "thread sizes, electrical safety, torque specifications, or repair diagnoses. If screws or "
    "small parts are blurry, occluded, or ambiguous, set visible_count to null and confidence "
    "to 'unknown' and explain why in uncertainties. Distinguish visible observations from "
    "reassembly suggestions. Return strictly valid JSON matching the provided schema."
)


class AIProviderError(Exception):
    """Base class for upstream provider failures (mapped to HTTP 502)."""


class AIProviderNotConfigured(AIProviderError):
    """Raised when the API key is missing while mock mode is disabled (HTTP 503)."""


class AIValidationError(AIProviderError):
    """Raised when the model output does not match the strict schema (HTTP 502)."""


@dataclass(frozen=True)
class AIResult:
    analysis: StepAnalysisResponse
    tokens_input: int
    tokens_output: int


def build_user_prompt(
    object_label: str,
    step_number: int,
    previous_steps_summary: str,
) -> str:
    summary = previous_steps_summary.strip() or "(none — this is the first recorded step)"
    return (
        "Image A is the state before the operation. Image B is the state after the operation.\n"
        f"Assembly under service: {object_label}\n"
        f"Step number: {step_number}\n"
        f"Previously confirmed steps (most recent last): {summary}\n"
        "Describe only what visibly changed between Image A and Image B. "
        "If a detail cannot be seen clearly, record it in uncertainties instead of guessing. "
        "Mark review_required true whenever uncertainties exist, fastener confidence is unknown, "
        "or reversible_flag is false."
    )


def enforce_review_policy(analysis: StepAnalysisResponse) -> StepAnalysisResponse:
    """Server-side guard: uncertain or non-reversible results must be reviewed."""
    must_review = (
        bool(analysis.uncertainties)
        or analysis.fastener_observation.confidence == "unknown"
        or analysis.fastener_observation.visible_count is None
        or not analysis.reversible_flag
    )
    if must_review and not analysis.review_required:
        return analysis.model_copy(update={"review_required": True})
    return analysis


def parse_model_output(raw_text: str | None, model_used: str) -> StepAnalysisResponse:
    if not raw_text or not raw_text.strip():
        raise AIValidationError("Model returned an empty response")
    try:
        analysis = StepAnalysisResponse.model_validate_json(raw_text)
    except ValidationError as exc:
        raise AIValidationError(f"Model output failed schema validation: {exc}") from exc
    analysis = analysis.model_copy(update={"model_used": model_used, "is_mock": False})
    return enforce_review_policy(analysis)


def _extract_tokens(response: Any) -> tuple[int, int]:
    usage = getattr(response, "usage_metadata", None)
    if usage is None:
        return 0, 0
    tokens_in = getattr(usage, "prompt_token_count", None) or 0
    tokens_out = getattr(usage, "candidates_token_count", None) or 0
    return int(tokens_in), int(tokens_out)


async def _call_gemini_once(
    settings: Settings,
    before_bytes: bytes,
    before_mime: str,
    after_bytes: bytes,
    after_mime: str,
    object_label: str,
    step_number: int,
    previous_steps_summary: str,
) -> AIResult:
    from google import genai
    from google.genai import types

    client = genai.Client(api_key=settings.gemini_api_key)
    contents: list[Any] = [
        types.Part.from_bytes(data=before_bytes, mime_type=before_mime),
        types.Part.from_bytes(data=after_bytes, mime_type=after_mime),
        build_user_prompt(object_label, step_number, previous_steps_summary),
    ]
    config = types.GenerateContentConfig(
        system_instruction=SYSTEM_INSTRUCTION,
        response_mime_type="application/json",
        response_schema=StepAnalysisResponse,
        temperature=0.1,
    )
    response = await client.aio.models.generate_content(
        model=settings.gemini_model,
        contents=cast(Any, contents),
        config=config,
    )
    analysis = parse_model_output(getattr(response, "text", None), settings.gemini_model)
    tokens_in, tokens_out = _extract_tokens(response)
    return AIResult(analysis=analysis, tokens_input=tokens_in, tokens_output=tokens_out)


async def analyze_pair(
    before_bytes: bytes,
    before_mime: str,
    after_bytes: bytes,
    after_mime: str,
    object_label: str,
    step_number: int,
    previous_steps_summary: str,
    settings: Settings | None = None,
) -> AIResult:
    """Run one multimodal inference with a 15s timeout and 1 retry on transient errors."""
    cfg = settings or get_settings()
    if not cfg.gemini_api_key:
        raise AIProviderNotConfigured(
            "GEMINI_API_KEY is not configured on the backend. "
            "Set USE_MOCK_AI=true for local development or provide a key."
        )

    last_error: Exception | None = None
    for _attempt in range(2):
        try:
            return await asyncio.wait_for(
                _call_gemini_once(
                    cfg,
                    before_bytes,
                    before_mime,
                    after_bytes,
                    after_mime,
                    object_label,
                    step_number,
                    previous_steps_summary,
                ),
                timeout=cfg.analyze_timeout_seconds,
            )
        except (AIValidationError, AIProviderNotConfigured):
            raise
        except (TimeoutError, asyncio.TimeoutError) as exc:
            last_error = exc
        except Exception as exc:  # transient network / upstream 503-style failures
            last_error = exc
    raise AIProviderError(f"Gemini analysis failed after retry: {last_error}")
