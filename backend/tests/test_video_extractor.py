"""Tests for Mode B video keyframe extraction (pure algorithm + endpoint)."""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.services import video_keyframe_service as vks

SAMPLE_FPS = 2.0


def _scene(variant: str, brightness: int = 0, size: tuple[int, int] = (240, 320)) -> np.ndarray:
    """Synthetic workbench frame: a blue block present in variant 'a', removed in 'b'."""
    h, w = size
    frame = np.full((h, w, 3), 200, dtype=np.uint8)
    cv2.rectangle(frame, (20, 200), (300, 232), (40, 40, 40), thickness=-1)  # dark chassis edge
    if variant == "a":
        # Large mid-tone cover plate still fitted over the assembly
        cv2.rectangle(frame, (60, 40), (260, 190), (220, 110, 80), thickness=-1)
        cv2.circle(frame, (90, 65), 10, (20, 20, 20), thickness=-1)
        cv2.circle(frame, (230, 65), 10, (20, 20, 20), thickness=-1)
    else:
        # Cover removed: bright exposed bay with a dark PCB sub-assembly
        cv2.rectangle(frame, (60, 40), (260, 190), (245, 245, 245), thickness=-1)
        cv2.rectangle(frame, (80, 60), (240, 170), (40, 20, 10), thickness=-1)
        cv2.circle(frame, (130, 105), 20, (25, 25, 25), thickness=-1)
        cv2.rectangle(frame, (170, 90), (225, 130), (15, 15, 15), thickness=-1)
    if brightness:
        frame = np.clip(frame.astype(np.int16) + brightness, 0, 255).astype(np.uint8)
    return frame


def _motion_frame(seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    frame = _scene("a").copy()
    # A hand/tool crossing the ROI: a wide dark band that moves fast between frames
    x = 30 + (seed * 29) % 190
    cv2.rectangle(frame, (x, 0), (x + 90, 240), (25, 25, 90), thickness=-1)
    noise = rng.integers(-18, 18, frame.shape, dtype=np.int16)
    return np.clip(frame.astype(np.int16) + noise, 0, 255).astype(np.uint8)


def _build_frames(
    *,
    before_variant: str = "a",
    after_variant: str = "b",
    intrusion: bool = True,
    lighting_jump: bool = False,
) -> list[np.ndarray]:
    """Frames at 30 FPS: 30 stable A (samples at 0, 15), 45 motion (30..60), 60 stable B (75..120)."""
    frames: list[np.ndarray] = []
    for _ in range(30):
        frames.append(_scene(before_variant))
    for i in range(45):
        frames.append(_motion_frame(i))
    after_brightness = 60 if lighting_jump else 0
    for _ in range(60):
        frames.append(_scene(after_variant, brightness=after_brightness))
    return frames


def test_zero_mean_normalization_removes_global_brightness_shift() -> None:
    base = np.full((10, 10, 3), 100, dtype=np.uint8)
    bright = np.full((10, 10, 3), 200, dtype=np.uint8)
    norm_a, mean_a = vks.normalize_luminance(base)
    norm_b, mean_b = vks.normalize_luminance(bright)
    assert mean_a == pytest.approx(100.0)
    assert mean_b == pytest.approx(200.0)
    assert vks.mean_abs_diff(norm_a, norm_b) == pytest.approx(0.0)


def test_extracts_one_pair_for_single_structural_change() -> None:
    frames = _build_frames()
    samples = vks.sample_frames(frames, SAMPLE_FPS, 30.0)
    assert len(samples) == 9  # every 15th frame of 135 frames

    pairs = vks.select_keyframe_pairs(samples)
    assert len(pairs) == 1
    pair = pairs[0]
    assert pair.before_index == 0
    assert pair.after_index == 105
    assert pair.change_score >= 12.0
    assert pair.before_jpeg[:2] == b"\xff\xd8"
    assert pair.after_jpeg[:2] == b"\xff\xd8"


def test_transient_hand_intrusion_is_suppressed() -> None:
    frames = _build_frames(before_variant="a", after_variant="a")
    samples = vks.sample_frames(frames, SAMPLE_FPS, 30.0)
    pairs = vks.select_keyframe_pairs(samples)
    assert pairs == []


def test_lighting_event_is_rejected() -> None:
    frames = _build_frames(lighting_jump=True)
    samples = vks.sample_frames(frames, SAMPLE_FPS, 30.0)
    pairs = vks.select_keyframe_pairs(samples)
    assert pairs == []


def test_dhash_dedup_prunes_near_identical_frames() -> None:
    a = _scene("a")
    b = _scene("b")
    assert vks.hamming_distance(vks.dhash(a), vks.dhash(a)) == 0
    assert vks.hamming_distance(vks.dhash(a), vks.dhash(b)) >= 4
    # Duplicate structural change (same after-frame twice) is pruned.
    samples_b = vks.to_sampled_frame(b, 4, 2.0)
    samples_b2 = vks.to_sampled_frame(b.copy(), 8, 4.0)
    changed = vks.to_sampled_frame(b, 10, 5.0)
    assert vks.hamming_distance(samples_b.phash, samples_b2.phash) == 0
    assert changed.index == 10


def test_encode_jpeg_caps_longest_edge() -> None:
    big = np.zeros((1200, 2000, 3), dtype=np.uint8)
    data = vks.encode_jpeg(big)
    decoded = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    assert decoded.shape[1] == 1024
    assert decoded.shape[0] == 614


def _write_video(path: Path, frames: list[np.ndarray], fps: float = 30.0) -> bool:
    h, w = frames[0].shape[:2]
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), fps, (w, h))
    if not writer.isOpened():
        return False
    for frame in frames:
        writer.write(frame)
    writer.release()
    return True


def test_extract_keyframe_pairs_from_video_file(tmp_path: Path) -> None:
    video_path = tmp_path / "teardown.mp4"
    frames = _build_frames()
    if not _write_video(video_path, frames):
        pytest.skip("mp4v encoder not available in this OpenCV build")
    result = vks.extract_keyframe_pairs(str(video_path), sample_fps=SAMPLE_FPS)
    assert result.fps == pytest.approx(30.0, abs=0.5)
    assert result.sampled_frames >= 3
    assert len(result.pairs) == 1
    assert result.pairs[0].before_index == 0


def test_extract_raises_on_unreadable_file(tmp_path: Path) -> None:
    bad = tmp_path / "bad.mp4"
    bad.write_bytes(b"not a real video")
    with pytest.raises(ValueError):
        vks.extract_keyframe_pairs(str(bad))


def test_video_endpoint_rejects_non_video(client: TestClient) -> None:
    res = client.post(
        "/api/v1/video/extract-steps",
        files={"file": ("notes.txt", b"hello", "text/plain")},
    )
    assert res.status_code == 415


def test_video_endpoint_rejects_empty_payload(client: TestClient) -> None:
    res = client.post(
        "/api/v1/video/extract-steps",
        files={"file": ("empty.mp4", b"", "video/mp4")},
    )
    assert res.status_code == 422


def test_video_endpoint_rejects_corrupt_video(client: TestClient) -> None:
    res = client.post(
        "/api/v1/video/extract-steps",
        files={"file": ("broken.mp4", b"garbage-bytes", "video/mp4")},
    )
    assert res.status_code == 422


def test_video_endpoint_extracts_steps(client: TestClient, tmp_path: Path) -> None:
    video_path = tmp_path / "teardown.mp4"
    frames = _build_frames()
    if not _write_video(video_path, frames):
        pytest.skip("mp4v encoder not available in this OpenCV build")
    res = client.post(
        "/api/v1/video/extract-steps",
        data={"object_label": "Mechanical Keyboard"},
        files={"file": ("teardown.mp4", video_path.read_bytes(), "video/mp4")},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["source_filename"] == "teardown.mp4"
    assert len(body["keyframes"]) == 1
    pair = body["keyframes"][0]
    assert pair["mime_type"] == "image/jpeg"
    assert pair["before_image_base64"]
    assert pair["after_image_base64"]
    assert pair["change_score"] >= 12.0
