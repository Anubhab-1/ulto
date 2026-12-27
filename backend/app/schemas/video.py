"""Schemas for Mode B video keyframe extraction."""

from __future__ import annotations

from pydantic import BaseModel, Field


class KeyframePairResponse(BaseModel):
    before_index: int
    after_index: int
    before_timestamp: float
    after_timestamp: float
    before_image_base64: str = Field(description="JPEG payload, quality 80, max edge 1024px.")
    after_image_base64: str = Field(description="JPEG payload, quality 80, max edge 1024px.")
    mime_type: str = "image/jpeg"
    change_score: float


class VideoExtractionResponse(BaseModel):
    source_filename: str
    fps: float
    duration_seconds: float
    total_frames: int
    sampled_frames: int
    keyframes: list[KeyframePairResponse]
    message: str | None = None
