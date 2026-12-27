"""Mode B: headless video keyframe extraction (2 FPS, zero-mean luminance diff).

The algorithm mirrors the browser edge engine: frames are downscaled to
160x120, luminance-normalised with a zero-mean shift, and compared against the
last stable plateau. Motion bursts mark technician intervention; quiet
plateaus before and after a burst that differ by more than change_threshold
become candidate before/after step pairs. Near-identical after-frames are
pruned with a 64-bit difference hash (dHash, Hamming distance < 4).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import cv2
import numpy as np
from numpy.typing import NDArray

ImageArray = NDArray[Any]

FRAME_W = 160
FRAME_H = 120
DEFAULT_MAX_EDGE = 1024
DEFAULT_JPEG_QUALITY = 80


@dataclass
class SampledFrame:
    index: int  # original frame index in the source video
    timestamp: float  # seconds from video start
    frame: ImageArray  # full-resolution BGR frame
    small: ImageArray  # normalized float32 luminance, 120x160
    mean_luminance: float
    phash: int


@dataclass
class KeyframePair:
    before_index: int
    after_index: int
    before_timestamp: float
    after_timestamp: float
    before_jpeg: bytes
    after_jpeg: bytes
    change_score: float


@dataclass
class VideoExtractionResult:
    fps: float
    duration_seconds: float
    total_frames: int
    sampled_frames: int
    pairs: list[KeyframePair] = field(default_factory=list)


def normalize_luminance(rgb: ImageArray) -> tuple[ImageArray, float]:
    """Zero-mean luminance normalization on an RGB uint8 image."""
    rgb_f = rgb.astype(np.float32)
    luminance = 0.299 * rgb_f[:, :, 0] + 0.587 * rgb_f[:, :, 1] + 0.114 * rgb_f[:, :, 2]
    mean = float(luminance.mean())
    normalized = np.clip(luminance - mean + 128.0, 0.0, 255.0)
    return normalized, mean


def mean_abs_diff(a: ImageArray, b: ImageArray) -> float:
    return float(np.mean(np.abs(a - b)))


def dhash(frame_bgr: ImageArray, hash_size: int = 8) -> int:
    """64-bit difference hash: 9x8 grayscale, compare each pixel with its right neighbour."""
    gray = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY)
    resized = cv2.resize(gray, (hash_size + 1, hash_size), interpolation=cv2.INTER_AREA)
    bits = resized[:, 1:] > resized[:, :-1]
    value = 0
    for bit in bits.flatten():
        value = (value << 1) | int(bool(bit))
    return value


def hamming_distance(a: int, b: int) -> int:
    return int((a ^ b).bit_count())


def to_sampled_frame(frame_bgr: ImageArray, index: int, timestamp: float) -> SampledFrame:
    small_bgr = cv2.resize(frame_bgr, (FRAME_W, FRAME_H), interpolation=cv2.INTER_AREA)
    small_rgb = cv2.cvtColor(small_bgr, cv2.COLOR_BGR2RGB)
    small, mean = normalize_luminance(small_rgb)
    return SampledFrame(
        index=index,
        timestamp=timestamp,
        frame=frame_bgr,
        small=small,
        mean_luminance=mean,
        phash=dhash(frame_bgr),
    )


def sample_frames(frames: list[ImageArray], sample_fps: float, source_fps: float) -> list[SampledFrame]:
    """Downsample an in-memory list of contiguous BGR frames to sample_fps."""
    if not frames:
        return []
    step = max(1, int(round(source_fps / sample_fps)))
    samples: list[SampledFrame] = []
    for idx in range(0, len(frames), step):
        samples.append(to_sampled_frame(frames[idx], idx, idx / source_fps))
    return samples


def encode_jpeg(frame_bgr: ImageArray, max_edge: int = DEFAULT_MAX_EDGE, quality: int = DEFAULT_JPEG_QUALITY) -> bytes:
    h, w = frame_bgr.shape[:2]
    longest = max(h, w)
    if longest > max_edge:
        scale = max_edge / longest
        frame_bgr = cv2.resize(frame_bgr, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    ok, encoded = cv2.imencode(".jpg", frame_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        raise ValueError("Failed to encode keyframe as JPEG")
    return encoded.tobytes()


def select_keyframe_pairs(
    samples: list[SampledFrame],
    motion_threshold: float = 18.0,
    change_threshold: float = 12.0,
    lighting_reject_threshold: float = 25.0,
    settling_samples: int = 2,
    phash_min_distance: int = 4,
    max_pairs: int = 40,
) -> list[KeyframePair]:
    """Extract deduplicated candidate step pairs from 2 FPS luminance samples."""
    pairs: list[KeyframePair] = []
    if len(samples) < 2:
        return pairs

    last_stable = samples[0]
    prev = samples[0]
    motion_active = False
    quiet_run = 0
    prev_emitted_after_hash: int | None = None

    for sample in samples[1:]:
        activity = mean_abs_diff(sample.small, prev.small)
        prev = sample

        if activity > motion_threshold:
            motion_active = True
            quiet_run = 0
            continue

        if motion_active:
            quiet_run += 1
            if quiet_run < settling_samples:
                continue
            motion_active = False
            quiet_run = 0

        # Ambient lighting event: the whole settled scene changed brightness.
        # Hands occluding light during motion never reach this branch because
        # only settled plateau frames are compared with the last stable frame.
        lighting = abs(sample.mean_luminance - last_stable.mean_luminance)
        if lighting > lighting_reject_threshold:
            last_stable = sample
            continue

        change = mean_abs_diff(sample.small, last_stable.small)
        if change < change_threshold:
            # Transient intrusion or no visible physical change: keep baseline.
            continue

        if (
            prev_emitted_after_hash is not None
            and hamming_distance(sample.phash, prev_emitted_after_hash) < phash_min_distance
        ):
            last_stable = sample
            continue

        if len(pairs) >= max_pairs:
            break

        pairs.append(
            KeyframePair(
                before_index=last_stable.index,
                after_index=sample.index,
                before_timestamp=last_stable.timestamp,
                after_timestamp=sample.timestamp,
                before_jpeg=encode_jpeg(last_stable.frame),
                after_jpeg=encode_jpeg(sample.frame),
                change_score=round(change, 3),
            )
        )
        prev_emitted_after_hash = sample.phash
        last_stable = sample

    return pairs


def extract_keyframe_pairs(
    video_path: str,
    sample_fps: float = 2.0,
    motion_threshold: float = 18.0,
    change_threshold: float = 12.0,
    lighting_reject_threshold: float = 25.0,
    settling_samples: int = 2,
    phash_min_distance: int = 4,
    max_pairs: int = 40,
) -> VideoExtractionResult:
    capture = cv2.VideoCapture(video_path)
    if not capture.isOpened():
        raise ValueError("Unable to open video stream")

    try:
        source_fps = float(capture.get(cv2.CAP_PROP_FPS) or 0.0)
        if not (0.1 <= source_fps <= 240.0):
            source_fps = 30.0
        total_frames = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        step = max(1, int(round(source_fps / sample_fps)))

        samples: list[SampledFrame] = []
        index = 0
        while True:
            ok, frame = capture.read()
            if not ok:
                break
            if index % step == 0:
                samples.append(to_sampled_frame(frame, index, index / source_fps))
            index += 1
    finally:
        capture.release()

    duration = (total_frames / source_fps) if total_frames > 0 else (index / source_fps if index else 0.0)
    pairs = select_keyframe_pairs(
        samples,
        motion_threshold=motion_threshold,
        change_threshold=change_threshold,
        lighting_reject_threshold=lighting_reject_threshold,
        settling_samples=settling_samples,
        phash_min_distance=phash_min_distance,
        max_pairs=max_pairs,
    )
    return VideoExtractionResult(
        fps=source_fps,
        duration_seconds=round(duration, 2),
        total_frames=total_frames or index,
        sampled_frames=len(samples),
        pairs=pairs,
    )
