import logging
from pathlib import Path

from fastapi import Request

from app.config import Settings
from app.vision.embedder import DinoV2Embedder, ModelNotLoadedError
from app.vision.segmenter import FastSamSegmenter

logger = logging.getLogger(__name__)
SERVICE_ROOT = Path(__file__).resolve().parent.parent.parent


def _resolve_model_path(raw_path: str) -> Path:
    path = Path(raw_path)
    if path.is_absolute():
        return path
    return SERVICE_ROOT / path


class VisionRegistry:
    """Startup singleton container holding ONNX inference sessions."""

    def __init__(self) -> None:
        self._embedder: DinoV2Embedder | None = None
        self._segmenter: FastSamSegmenter | None = None
        self._status: dict[str, bool] = {"dinov2": False, "fastsam": False}

    def load_models(self, settings: Settings) -> dict[str, bool]:
        """Load ONNX models once during FastAPI lifespan startup without crashing if absent."""
        dinov2_path = _resolve_model_path(settings.DINOV2_MODEL_PATH)
        fastsam_path = _resolve_model_path(settings.FASTSAM_MODEL_PATH)

        dinov2_loaded = False
        try:
            self._embedder = DinoV2Embedder(
                model_path=dinov2_path,
                embedding_dim=settings.EMBEDDING_DIM,
            )
            dinov2_loaded = True
            logger.info("Loaded DINOv2 ONNX model from %s", dinov2_path)
        except ModelNotLoadedError as exc:
            self._embedder = None
            logger.warning("DINOv2 ONNX unavailable (%s)", exc)
        except Exception as exc:
            self._embedder = None
            logger.warning("Failed to load DINOv2 ONNX at %s: %s", dinov2_path, exc)

        fastsam_loaded = False
        try:
            self._segmenter = FastSamSegmenter(model_path=fastsam_path)
            fastsam_loaded = self._segmenter.is_loaded
            if fastsam_loaded:
                logger.info("Loaded FastSAM-s ONNX model from %s", fastsam_path)
            else:
                logger.warning(
                    "FastSAM-s ONNX file missing at %s; center_crop_fallback enabled.",
                    fastsam_path,
                )
        except Exception as exc:
            logger.warning(
                "Failed to load FastSAM-s ONNX at %s (%s); using center_crop_fallback.",
                fastsam_path,
                exc,
            )
            self._segmenter = FastSamSegmenter(model_path=None)

        self._status = {"dinov2": dinov2_loaded, "fastsam": fastsam_loaded}
        return self.get_status()

    def get_status(self) -> dict[str, bool]:
        return dict(self._status)

    def require_embedder(self) -> DinoV2Embedder:
        if self._embedder is None:
            raise ModelNotLoadedError(
                "DINOv2 ONNX model is not loaded. Export dinov2_vits14.onnx to weights/ first."
            )
        return self._embedder

    def get_segmenter(self) -> FastSamSegmenter:
        if self._segmenter is None:
            self._segmenter = FastSamSegmenter(model_path=None)
        return self._segmenter


def get_vision_registry(request: Request) -> VisionRegistry:
    """Retrieve the startup VisionRegistry singleton from FastAPI app.state."""
    registry: VisionRegistry | None = getattr(
        request.app.state, "vision_registry", None
    )
    if registry is None:
        raise ModelNotLoadedError("VisionRegistry is not initialized.")
    return registry
