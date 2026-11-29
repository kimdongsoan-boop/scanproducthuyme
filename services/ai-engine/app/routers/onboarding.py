import base64
import time

import cv2
import numpy as np
from fastapi import APIRouter, Depends, File, Form, UploadFile

from app.config import Settings, get_settings
from app.schemas import AngleTag, ExtractSampleResponse
from app.security import ApiError, verify_api_key
from app.vision.preprocess import (
    apply_clahe,
    compute_blur_score,
    compute_glare_ratio,
    decode_image_bytes,
    is_image_blurry,
)
from app.vision.registry import VisionRegistry, get_vision_registry

router = APIRouter(
    prefix="/ai/v1",
    tags=["Admin Onboarding"],
    dependencies=[Depends(verify_api_key)],
)

PREVIEW_MAX_EDGE_PX = 320
PREVIEW_JPEG_QUALITY = 75


def _encode_preview_base64(image_bgr: np.ndarray) -> str | None:
    height, width = image_bgr.shape[:2]
    max_edge = max(height, width)
    if max_edge > PREVIEW_MAX_EDGE_PX:
        scale = PREVIEW_MAX_EDGE_PX / float(max_edge)
        new_w = max(1, int(round(width * scale)))
        new_h = max(1, int(round(height * scale)))
        preview = cv2.resize(image_bgr, (new_w, new_h), interpolation=cv2.INTER_AREA)
    else:
        preview = image_bgr

    ok, encoded = cv2.imencode(
        ".jpg",
        preview,
        [int(cv2.IMWRITE_JPEG_QUALITY), PREVIEW_JPEG_QUALITY],
    )
    if not ok:
        return None
    return base64.b64encode(encoded.tobytes()).decode("ascii")


@router.post("/extract-sample", response_model=ExtractSampleResponse)
async def extract_sample(
    image: UploadFile | None = File(default=None),
    file: UploadFile | None = File(default=None),
    angle_tag: AngleTag = Form(default="other"),
    registry: VisionRegistry = Depends(get_vision_registry),
    settings: Settings = Depends(get_settings),
) -> ExtractSampleResponse:
    """Validate sample quality (blur/glare), crop object, and extract 384-dim embedding."""
    upload = image if image is not None else file
    if upload is None:
        raise ApiError(
            status_code=400,
            error_code="VALIDATION_ERROR",
            message="Missing sample image file in multipart form-data.",
            details={"field": "image", "reason": "INVALID_IMAGE"},
        )

    embedder = registry.require_embedder()
    segmenter = registry.get_segmenter()

    start_time = time.perf_counter()
    raw_bytes = await upload.read()
    try:
        image_bgr = decode_image_bytes(raw_bytes)
    except ValueError as exc:
        raise ApiError(
            status_code=400,
            error_code="VALIDATION_ERROR",
            message=f"Invalid sample image payload: {exc}",
            details={"field": "image", "reason": "INVALID_IMAGE"},
        ) from exc

    blur_score = compute_blur_score(image_bgr)
    glare_ratio = compute_glare_ratio(image_bgr)
    is_blurry = is_image_blurry(blur_score, settings.LAPLACIAN_BLUR_THRESHOLD)
    has_glare = glare_ratio > settings.GLARE_WARNING_THRESHOLD

    quality_warnings: list[str] = []
    if is_blurry:
        quality_warnings.append(
            f"Ảnh bị mờ (Laplacian={blur_score:.1f} < {settings.LAPLACIAN_BLUR_THRESHOLD:.1f}). "
            "Vui lòng giữ máy ổn định cách linh kiện 15–20cm."
        )
    if has_glare:
        quality_warnings.append(
            f"Bề mặt bị lóa sáng ({glare_ratio:.1%}). "
            "Khuyến nghị điều chỉnh góc đèn tản đều hoặc chụp trên nền nhám tối."
        )

    preprocessed = (
        apply_clahe(image_bgr) if settings.ENABLE_CLAHE else image_bgr
    )
    cropped, _crop_mode = segmenter.crop_primary_object(preprocessed)
    crop_preview_base64 = _encode_preview_base64(cropped)

    embedding: list[float] | None = None
    if not is_blurry:
        embedding = embedder.embed(cropped)

    is_acceptable = (not is_blurry) and (not has_glare)
    latency_ms = max(1, int(round((time.perf_counter() - start_time) * 1000.0)))

    return ExtractSampleResponse(
        angle_tag=angle_tag,
        blur_score=round(blur_score, 2),
        glare_ratio=round(glare_ratio, 4),
        is_acceptable=is_acceptable,
        quality_warnings=quality_warnings,
        embedding=embedding,
        crop_preview_base64=crop_preview_base64,
        latency_ms=latency_ms,
    )
