"""Deterministic mock AI provider used when USE_MOCK_AI=true.

Produces a fully schema-compliant response with zero network calls so the
test suite and local development stay cost-free.
"""

from __future__ import annotations

from app.schemas.analysis import FastenerObservation, StepAnalysisResponse


class MockAIService:
    @staticmethod
    def generate_step_analysis(step_number: int, object_label: str) -> StepAnalysisResponse:
        return StepAnalysisResponse(
            observed_action=f"Component removed from {object_label} (Step {step_number})",
            visible_changes=[
                "Fasteners detached from primary mounting plate",
                "Sub-assembly separated from main housing",
            ],
            fastener_observation=FastenerObservation(
                visible_count=4,
                confidence="high",
                note="Phillips-style drive heads visible on detached fasteners",
            ),
            affected_region_hint="perimeter boundary",
            uncertainties=[],
            suggested_reassembly=(
                f"Realign sub-assembly to main housing and secure 4 fasteners (Step {step_number} Reverse)"
            ),
            reversible_flag=True,
            review_required=False,
            model_used="mock-provider-v1",
            is_mock=True,
        )
