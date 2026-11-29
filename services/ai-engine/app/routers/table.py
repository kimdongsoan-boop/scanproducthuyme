import time

from fastapi import APIRouter, Depends, File, Form, UploadFile

from app.config import Settings, get_settings
from app.schemas import AnalyzeTableResponse
from app.security import ApiError, verify_api_key
from app.vision.preprocess import (
    compute_blur_score,
    decode_image_bytes,
    is_image_blurry,
)
from app.vision.registry import VisionRegistry, get_vision_registry
from app.vision.table_pipeline import analyze_table_image

router = APIRouter(
    prefix="/ai/v1",
    tags=["Table Multi-Scan"],
    dependencies=[Depends(verify_api_key)],
)


@router.post("/analyze-table", response_model=AnalyzeTableResponse)
async def analyze_table(
    image: UploadFile | None = File(default=None),
    file: UploadFile | None = File(default=None),
    use_aruco: bool = Form(default=True),
    registry: VisionRegistry = Depends(get_vision_registry),
    settings: Settings = Depends(get_settings),
) -> AnalyzeTableResponse:
    """Warp A4 ArUco mat, measure parts in mm via minAreaRect, and extract 384-dim embeddings."""
    upload = image if image is not None else file
    if upload is None:
        raise ApiError(
            status_code=400,
            error_code="VALIDATION_ERROR",
            message="Missing table image file in multipart form-data.",
            details={"field": "image", "reason": "INVALID_IMAGE"},
        )

    embedder = registry.require_embedder()

    start_time = time.perf_counter()
    raw_bytes = await upload.read()
    try:
        image_bgr = decode_image_bytes(raw_bytes)
    except ValueError as exc:
        raise ApiError(
            status_code=400,
            error_code="VALIDATION_ERROR",
            message=f"Invalid table image payload: {exc}",
            details={"field": "image", "reason": "INVALID_IMAGE"},
        ) from exc

    blur_score = compute_blur_score(image_bgr)
    if is_image_blurry(blur_score, settings.LAPLACIAN_BLUR_THRESHOLD):
        raise ApiError(
            status_code=400,
            error_code="BLURRY_IMAGE",
            message="Ảnh mặt bàn bị mờ. Vui lòng giữ máy ổn định và chụp lại.",
            details={
                "blur_score": round(blur_score, 2),
                "blur_threshold": settings.LAPLACIAN_BLUR_THRESHOLD,
            },
        )

    result = analyze_table_image(
        image_bgr,
        embedder,
        use_aruco=use_aruco,
        enable_clahe=settings.ENABLE_CLAHE,
        aruco_dict_name=settings.ARUCO_DICT_NAME,
    )
    latency_ms = max(1, int(round((time.perf_counter() - start_time) * 1000.0)))

    return AnalyzeTableResponse(
        aruco_detected=result.aruco_detected,
        aruco_markers_found=result.aruco_markers_found,
        detected_marker_ids=result.detected_marker_ids,
        pixel_per_mm=result.pixel_per_mm,
        detections=result.detections,
        warped_image_base64=result.warped_image_base64,
        latency_ms=latency_ms,
    )
