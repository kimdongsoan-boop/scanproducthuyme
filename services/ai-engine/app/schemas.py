from typing import Any, Literal

from pydantic import BaseModel, Field

AiErrorCode = Literal[
    "BLURRY_IMAGE",
    "ARUCO_NOT_FOUND",
    "AI_OFFLINE",
    "PAYLOAD_TOO_LARGE",
    "VALIDATION_ERROR",
    "UNAUTHORIZED",
    "INTERNAL_ERROR",
]

AngleTag = Literal["top", "side", "angled_45", "closeup", "other"]


class AiErrorDetail(BaseModel):
    code: AiErrorCode
    message: str
    details: dict[str, Any] | None = None


class AiErrorResponse(BaseModel):
    success: Literal[False] = False
    error_code: AiErrorCode
    message: str
    error: AiErrorDetail


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    models_loaded: bool
    models_detail: dict[str, bool]
    embedding_dim: Literal[384] = 384
    version: str


class AuthCheckResponse(BaseModel):
    authenticated: Literal[True] = True


class FrameEmbeddingResult(BaseModel):
    index: int
    blur_score: float
    accepted: bool
    embedding: list[float] | None = None


class EmbedSingleResponse(BaseModel):
    success: Literal[True] = True
    frames: list[FrameEmbeddingResult]
    mean_embedding: list[float] = Field(min_length=384, max_length=384)
    frames_accepted: int
    frames_rejected: int
    latency_ms: int


class ExtractSampleResponse(BaseModel):
    success: Literal[True] = True
    angle_tag: AngleTag
    blur_score: float
    glare_ratio: float
    is_acceptable: bool
    quality_warnings: list[str]
    embedding: list[float] | None = None
    crop_preview_base64: str | None = None
    latency_ms: int


class BoundingBoxNorm(BaseModel):
    x_min: float
    y_min: float
    x_max: float
    y_max: float


class RotatedBoxNorm(BaseModel):
    cx: float
    cy: float
    width: float
    height: float
    angle: float


class TableDetectionItem(BaseModel):
    det_id: int
    bbox_norm: BoundingBoxNorm
    rotated_box_norm: RotatedBoxNorm
    length_mm: float | None = None
    width_mm: float | None = None
    embedding: list[float] = Field(min_length=384, max_length=384)


class AnalyzeTableResponse(BaseModel):
    success: Literal[True] = True
    aruco_detected: bool
    aruco_markers_found: int
    detected_marker_ids: list[int]
    pixel_per_mm: float | None = None
    detections: list[TableDetectionItem]
    warped_image_base64: str
    latency_ms: int
