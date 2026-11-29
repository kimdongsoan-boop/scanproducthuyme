from pathlib import Path
from typing import Any

import numpy as np
import onnxruntime as ort

from app.vision.preprocess import l2_normalize, prepare_dinov2_tensor


class ModelNotLoadedError(RuntimeError):
    """Raised when inference is requested before the ONNX model is loaded."""


def select_onnx_providers() -> list[str]:
    """Prefer CUDAExecutionProvider when available, always falling back to CPU."""
    available = ort.get_available_providers()
    if "CUDAExecutionProvider" in available:
        return ["CUDAExecutionProvider", "CPUExecutionProvider"]
    return ["CPUExecutionProvider"]


class DinoV2Embedder:
    """ONNX Runtime wrapper for DINOv2-small producing 384-dim L2-normalized vectors."""

    def __init__(
        self,
        model_path: str | Path | None = None,
        embedding_dim: int = 384,
        session: Any = None,
    ) -> None:
        self._embedding_dim = embedding_dim
        if session is not None:
            self._session = session
        elif model_path is not None:
            resolved = Path(model_path)
            if not resolved.is_file():
                raise ModelNotLoadedError(
                    f"DINOv2 ONNX model file not found: {resolved}"
                )
            self._session = ort.InferenceSession(
                str(resolved),
                providers=select_onnx_providers(),
            )
        else:
            raise ModelNotLoadedError("No DINOv2 ONNX model path or session provided.")

        inputs = self._session.get_inputs()
        self._input_name: str = inputs[0].name
        self._input_size: int = self._infer_input_size(inputs[0].shape)

    @staticmethod
    def _infer_input_size(shape: list[Any] | tuple[Any, ...]) -> int:
        if len(shape) == 4 and isinstance(shape[2], int) and shape[2] > 0:
            return int(shape[2])
        return 224

    def embed(self, image_bgr: np.ndarray) -> list[float]:
        """Extract a single L2-normalized 384-dim embedding from a BGR image."""
        if self._session is None:
            raise ModelNotLoadedError("DINOv2 ONNX session is not initialized.")

        tensor = prepare_dinov2_tensor(image_bgr, size=self._input_size)
        outputs = self._session.run(None, {self._input_name: tensor})
        raw = np.asarray(outputs[0], dtype=np.float32)

        if raw.ndim == 2 and raw.shape[0] == 1:
            vec = raw[0]
        elif raw.ndim == 3 and raw.shape[0] == 1:
            vec = raw[0, 0, :]
        else:
            vec = raw.reshape(-1)

        if vec.shape != (self._embedding_dim,):
            raise RuntimeError(
                f"Expected DINOv2 output shape ({self._embedding_dim},), got {vec.shape}"
            )

        normalized = l2_normalize(vec)
        return [float(x) for x in normalized.tolist()]

    @staticmethod
    def embed_mean(vectors: list[list[float]], expected_dim: int = 384) -> list[float]:
        """Compute L2-normalized mean embedding across multiple sharp frames."""
        if not vectors:
            raise ValueError("Cannot compute mean embedding from an empty vector list.")

        for idx, vec in enumerate(vectors):
            if len(vec) != expected_dim:
                raise RuntimeError(
                    f"Vector at index {idx} has dim {len(vec)}, expected {expected_dim}"
                )

        stacked = np.asarray(vectors, dtype=np.float32)
        mean_vec = np.mean(stacked, axis=0)
        normalized = l2_normalize(mean_vec)
        return [float(x) for x in normalized.tolist()]
