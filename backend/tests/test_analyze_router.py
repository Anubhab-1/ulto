"""Integration tests for POST /api/v1/analyze-pair and the AI schema guard."""

from __future__ import annotations

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.schemas.analysis import StepAnalysisResponse
from app.services import gemini_service
from tests.conftest import JPEG_A, JPEG_B


def _post_pair(
    client: TestClient,
    *,
    before: tuple[str, bytes, str] = ("before.jpg", JPEG_A, "image/jpeg"),
    after: tuple[str, bytes, str] = ("after.jpg", JPEG_B, "image/jpeg"),
    data: dict[str, str] | None = None,
) -> Any:
    form = {"object_label": "Mechanical Gaming Keyboard", "step_number": "1", "previous_steps_summary": ""}
    if data:
        form.update(data)
    return client.post(
        "/api/v1/analyze-pair",
        data=form,
        files={"before_image": before, "after_image": after},
    )


def test_health_reports_mock_mode(client: TestClient) -> None:
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["use_mock_ai"] is True


def test_mock_analysis_returns_strict_schema(client: TestClient) -> None:
    res = _post_pair(client)
    assert res.status_code == 200
    body = res.json()
    parsed = StepAnalysisResponse.model_validate(body)
    assert parsed.is_mock is True
    assert parsed.model_used == "mock-provider-v1"
    assert parsed.observed_action == "Component removed from Mechanical Gaming Keyboard (Step 1)"
    assert parsed.fastener_observation.visible_count == 4
    assert parsed.fastener_observation.confidence == "high"
    assert res.headers["X-Ulto-Mock"] == "true"
    assert "X-Ulto-Latency-Ms" in res.headers
    assert res.headers["Cache-Control"] == "no-store"


def test_mock_analysis_is_deterministic(client: TestClient) -> None:
    first = _post_pair(client, data={"step_number": "3"}).json()
    second = _post_pair(client, data={"step_number": "3"}).json()
    assert first == second


def test_rejects_non_image_mime(client: TestClient) -> None:
    res = _post_pair(client, before=("before.txt", b"hello", "text/plain"))
    assert res.status_code == 415


def test_rejects_empty_image(client: TestClient) -> None:
    res = _post_pair(client, after=("after.jpg", b"", "image/jpeg"))
    assert res.status_code == 422


def test_rejects_oversized_image(client: TestClient) -> None:
    big = b"\xff\xd8\xff" + b"\x00" * (2 * 1024 * 1024 + 10)
    res = _post_pair(client, before=("before.jpg", big, "image/jpeg"))
    assert res.status_code == 413


def test_requires_step_number(client: TestClient) -> None:
    res = client.post(
        "/api/v1/analyze-pair",
        data={"object_label": "Mouse"},
        files={
            "before_image": ("before.jpg", JPEG_A, "image/jpeg"),
            "after_image": ("after.jpg", JPEG_B, "image/jpeg"),
        },
    )
    assert res.status_code == 422


def test_real_mode_without_key_returns_503(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("USE_MOCK_AI", "false")
    res = _post_pair(client)
    assert res.status_code == 503
    assert "GEMINI_API_KEY" in res.json()["detail"]


def test_real_mode_routes_through_gemini_service(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("USE_MOCK_AI", "false")

    captured: dict[str, object] = {}

    async def fake_analyze_pair(**kwargs: object) -> gemini_service.AIResult:
        captured.update(kwargs)
        analysis = gemini_service.parse_model_output(
            json.dumps(
                {
                    "observed_action": "Top cover plate lifted from chassis",
                    "visible_changes": ["Cover separated from chassis"],
                    "fastener_observation": {
                        "visible_count": None,
                        "confidence": "unknown",
                        "note": "Fastener heads are occluded by shadow",
                    },
                    "affected_region_hint": "top edge",
                    "uncertainties": ["Shadow hides the lower seam"],
                    "suggested_reassembly": "Suggestion: reseat the top cover plate.",
                    "reversible_flag": True,
                    "review_required": False,
                    "model_used": "gemini-3.5-flash-lite",
                    "is_mock": False,
                }
            ),
            "gemini-3.5-flash-lite",
        )
        return gemini_service.AIResult(analysis=analysis, tokens_input=1200, tokens_output=180)

    monkeypatch.setattr(gemini_service, "analyze_pair", fake_analyze_pair)
    res = _post_pair(client)
    assert res.status_code == 200
    body = res.json()
    assert body["is_mock"] is False
    assert body["model_used"] == "gemini-3.5-flash-lite"
    # Guard: uncertainty forces review_required even when the model said false.
    assert body["review_required"] is True
    assert body["fastener_observation"]["visible_count"] is None
    assert res.headers["X-Ulto-Tokens-Input"] == "1200"
    assert res.headers["X-Ulto-Tokens-Output"] == "180"
    assert captured["object_label"] == "Mechanical Gaming Keyboard"
    assert captured["before_mime"] == "image/jpeg"


def test_gemini_error_maps_to_502(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("USE_MOCK_AI", "false")

    async def failing_analyze_pair(**kwargs: object) -> gemini_service.AIResult:
        raise gemini_service.AIProviderError("upstream unavailable")

    monkeypatch.setattr(gemini_service, "analyze_pair", failing_analyze_pair)
    res = _post_pair(client)
    assert res.status_code == 502


def test_parse_model_output_rejects_invalid_json() -> None:
    with pytest.raises(gemini_service.AIValidationError):
        gemini_service.parse_model_output("not json", "gemini-3.5-flash-lite")
    with pytest.raises(gemini_service.AIValidationError):
        gemini_service.parse_model_output(None, "gemini-3.5-flash-lite")
    with pytest.raises(gemini_service.AIValidationError):
        # confidence value outside the allowed literal set
        gemini_service.parse_model_output(
            json.dumps({"observed_action": "x", "visible_changes": [], "fastener_observation": {"visible_count": 1, "confidence": "certain", "note": "n"}, "affected_region_hint": "x", "uncertainties": [], "suggested_reassembly": "x", "reversible_flag": True, "review_required": False}),
            "gemini-3.5-flash-lite",
        )


def test_system_instruction_is_exact() -> None:
    text = gemini_service.SYSTEM_INSTRUCTION
    assert text.startswith("You are a visual documentation assistant for a physical disassembly session.")
    assert "Never guess or infer hidden internal components" in text
    assert "visible_count to null and confidence to 'unknown'" in text
    assert text.endswith("Return strictly valid JSON matching the provided schema.")
