"""POST /api/v1/video/extract-steps — Mode B headless video keyframe extraction."""

from __future__ import annotations

import asyncio
import base64
import os
import tempfile
from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, UploadFile, status

from app.config import get_settings
from app.schemas.video import KeyframePairResponse, VideoExtractionResponse
from app.services import video_keyframe_service

router = APIRouter(prefix="/api/v1/video", tags=["video"])

ALLOWED_VIDEO_MIME: frozenset[str] = frozenset({"video/mp4", "video/webm"})
ALLOWED_VIDEO_EXT: frozenset[str] = frozenset({".mp4", ".webm", ".m4v", ".mov"})


def _pick_suffix(filename: str | None, mime: str) -> str:
    ext = os.path.splitext(filename or "")[1].lower()
    if ext in ALLOWED_VIDEO_EXT:
        return ext
    return ".webm" if mime == "video/webm" else ".mp4"


@router.post(
    "/extract-steps",
    response_model=VideoExtractionResponse,
    responses={
        413: {"description": "Video exceeds size limit"},
        415: {"description": "Unsupported video type"},
        422: {"description": "Video could not be decoded"},
    },
)
async def extract_steps(
    file: Annotated[UploadFile, File(description="MP4 or WebM teardown video")],
    object_label: Annotated[str, Form(max_length=120)] = "Uploaded teardown",
) -> VideoExtractionResponse:
    settings = get_settings()
    mime = (file.content_type or "").lower().split(";")[0].strip()
    if mime not in ALLOWED_VIDEO_MIME:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported video MIME type '{mime or 'unknown'}'. Allowed: video/mp4, video/webm.",
        )

    payload = await file.read()
    if not payload:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Empty video payload.")
    if len(payload) > settings.max_video_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"Video exceeds {settings.max_video_bytes} bytes.",
        )

    suffix = _pick_suffix(file.filename, mime)
    tmp_path: str | None = None
    try:
        # OpenCV needs a seekable file. The temp file is removed in the finally block.
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as handle:
            tmp_path = handle.name
            handle.write(payload)

        def _run() -> video_keyframe_service.VideoExtractionResult:
            assert tmp_path is not None
            return video_keyframe_service.extract_keyframe_pairs(
                tmp_path,
                sample_fps=settings.video_sample_fps,
                max_pairs=settings.video_max_pairs,
            )

        result = await asyncio.to_thread(_run)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Video could not be decoded: {exc}",
        ) from exc
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.remove(tmp_path)

    keyframes = [
        KeyframePairResponse(
            before_index=pair.before_index,
            after_index=pair.after_index,
            before_timestamp=round(pair.before_timestamp, 2),
            after_timestamp=round(pair.after_timestamp, 2),
            before_image_base64=base64.b64encode(pair.before_jpeg).decode("ascii"),
            after_image_base64=base64.b64encode(pair.after_jpeg).decode("ascii"),
            change_score=pair.change_score,
        )
        for pair in result.pairs
    ]
    message: str | None = None
    if not keyframes:
        message = (
            "No stable structural changes were detected. Keep the camera fixed and let the "
            "work area settle for about a second after each action."
        )

    return VideoExtractionResponse(
        source_filename=file.filename or "teardown",
        fps=round(result.fps, 2),
        duration_seconds=result.duration_seconds,
        total_frames=result.total_frames,
        sampled_frames=result.sampled_frames,
        keyframes=keyframes,
        message=message,
    )
