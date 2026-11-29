import time

from fastapi import APIRouter, Depends, File, UploadFile

from app.config import Settings, get_settings
from app.schemas import EmbedSingleResponse, FrameEmbeddingResult
from app.security import ApiError, verify_api_key
from app.vision.preprocess import (
    apply_clahe,
    compute_blur_score,
    decode_image_bytes,
    is_image_blurry,
)
from app.vision.registry import VisionRegistry, get_vision_registry

router = APIRouter(
    prefix="/ai/v1",
    tags=["Single Scan"],
    dependencies=[Depends(verify_api_key)],
)

MIN_SINGLE_FRAMES = 1
MAX_SINGLE_FRAMES = 4


@router.post("/embed-single", response_model=EmbedSingleResponse)
async def embed_single(
    images: list[UploadFile] | None = File(default=None),
    files: list[UploadFile] | None = File(default=None),
    registry: VisionRegistry = Depends(get_vision_registry),
    settings: Settings = Depends(get_settings),
) -> EmbedSingleResponse:
    """Filter blurry frames, segment centered part, and return 384-dim mean embedding."""
    uploads = images if images is not None else (files or [])
    if len(uploads) < MIN_SINGLE_FRAMES or len(uploads) > MAX_SINGLE_FRAMES:
        raise ApiError(
            status_code=400,
            error_code="VALIDATION_ERROR",
            message=(
                f"Expected between {MIN_SINGLE_FRAMES} and {MAX_SINGLE_FRAMES} "
                f"images, received {len(uploads)}."
            ),
            details={
                "field": "images",
                "min_frames": MIN_SINGLE_FRAMES,
                "max_frames": MAX_SINGLE_FRAMES,
                "received": len(uploads),
            },
        )

    embedder = registry.require_embedder()
    segmenter = registry.get_segmenter()

    start_time = time.perf_counter()
    frames: list[FrameEmbeddingResult] = []
    accepted_vectors: list[list[float]] = []

    for idx, upload in enumerate(uploads):
        raw_bytes = await upload.read()
        try:
            image_bgr = decode_image_bytes(raw_bytes)
        except ValueError as exc:
            raise ApiError(
                status_code=400,
                error_code="VALIDATION_ERROR",
                message=f"Invalid image payload at index {idx}: {exc}",
                details={"frame_index": idx, "reason": "INVALID_IMAGE"},
            ) from exc

        blur_score = compute_blur_score(image_bgr)
        if is_image_blurry(blur_score, settings.LAPLACIAN_BLUR_THRESHOLD):
            frames.append(
                FrameEmbeddingResult(
                    index=idx,
                    blur_score=round(blur_score, 2),
                    accepted=False,
                    embedding=None,
                )
            )
            continue

        preprocessed = (
            apply_clahe(image_bgr) if settings.ENABLE_CLAHE else image_bgr
        )
        cropped, _crop_mode = segmenter.crop_primary_object(preprocessed)
        vector = embedder.embed(cropped)

        accepted_vectors.append(vector)
        frames.append(
            FrameEmbeddingResult(
                index=idx,
                blur_score=round(blur_score, 2),
                accepted=True,
                embedding=vector,
            )
        )

    if not accepted_vectors:
        raise ApiError(
            status_code=400,
            error_code="BLURRY_IMAGE",
            message=(
                "Tất cả ảnh gửi lên đều bị mờ. Vui lòng giữ máy cách linh kiện "
                "15–20cm và chụp lại."
            ),
            details={
                "frames_total": len(frames),
                "blur_scores": [frame.blur_score for frame in frames],
                "blur_threshold": settings.LAPLACIAN_BLUR_THRESHOLD,
            },
        )

    mean_embedding = embedder.embed_mean(
        accepted_vectors, expected_dim=settings.EMBEDDING_DIM
    )
    latency_ms = max(1, int(round((time.perf_counter() - start_time) * 1000.0)))

    return EmbedSingleResponse(
        frames=frames,
        mean_embedding=mean_embedding,
        frames_accepted=len(accepted_vectors),
        frames_rejected=len(frames) - len(accepted_vectors),
        latency_ms=latency_ms,
    )
