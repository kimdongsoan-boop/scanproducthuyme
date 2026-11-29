import py_compile
from pathlib import Path
from types import SimpleNamespace

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import app
from app.vision.embedder import DinoV2Embedder, ModelNotLoadedError
from app.vision.preprocess import (
    apply_clahe,
    compute_blur_score,
    compute_glare_ratio,
    decode_image_bytes,
    is_image_blurry,
    l2_normalize,
    prepare_dinov2_tensor,
)
from app.vision.registry import VisionRegistry
from app.vision.segmenter import FastSamSegmenter

SERVICE_ROOT = Path(__file__).resolve().parent.parent


def _make_sharp_mechanical_image(size: int = 256) -> np.ndarray:
    """Create a synthetic high-contrast checkerboard/part image."""
    img = np.full((size, size, 3), 40, dtype=np.uint8)
    for y in range(20, size - 20, 16):
        for x in range(20, size - 20, 16):
            if ((x // 16) + (y // 16)) % 2 == 0:
                cv2.rectangle(img, (x, y), (x + 12, y + 12), (230, 230, 230), -1)
    cv2.circle(img, (size // 2, size // 2), 45, (255, 255, 255), 3)
    return img


class _StubOnnxSession:
    """Unit-test-only ONNX InferenceSession stub for dimension contract verification."""

    def __init__(self, output_array: np.ndarray, input_size: int = 224) -> None:
        self._output = output_array
        self._input_size = input_size

    def get_inputs(self) -> list[SimpleNamespace]:
        return [SimpleNamespace(name="pixel_values", shape=[1, 3, self._input_size, self._input_size])]

    def run(self, _output_names: None, _feed: dict[str, np.ndarray]) -> list[np.ndarray]:
        return [self._output]


def test_decode_and_laplacian_blur_check() -> None:
    sharp = _make_sharp_mechanical_image()
    blurred = cv2.GaussianBlur(sharp, (31, 31), 9.0)

    ok, encoded = cv2.imencode(".jpg", sharp)
    assert ok is True
    decoded = decode_image_bytes(encoded.tobytes())
    assert decoded.shape[:2] == sharp.shape[:2]

    with pytest.raises(ValueError, match="INVALID_IMAGE"):
        decode_image_bytes(b"not-an-image")

    sharp_score = compute_blur_score(sharp)
    blur_score = compute_blur_score(blurred)

    assert sharp_score > blur_score * 5.0
    assert is_image_blurry(sharp_score, threshold=80.0) is False
    assert is_image_blurry(blur_score, threshold=80.0) is True


def test_clahe_and_glare_ratio() -> None:
    dark_img = np.full((128, 128, 3), 25, dtype=np.uint8)
    glare_img = np.full((128, 128, 3), 255, dtype=np.uint8)

    assert compute_glare_ratio(dark_img) == pytest.approx(0.0, abs=1e-6)
    assert compute_glare_ratio(glare_img) > 0.95

    mixed_img = _make_sharp_mechanical_image()
    mixed_img[10:60, 10:60] = 255
    enhanced = apply_clahe(mixed_img)
    assert enhanced.shape == mixed_img.shape
    assert enhanced.dtype == np.uint8


def test_dinov2_tensor_and_l2_normalization() -> None:
    rect_img = np.full((120, 240, 3), 120, dtype=np.uint8)
    tensor = prepare_dinov2_tensor(rect_img, size=224)

    assert tensor.shape == (1, 3, 224, 224)
    assert tensor.dtype == np.float32

    vec = np.array([3.0, 4.0] + [0.0] * 382, dtype=np.float32)
    unit = l2_normalize(vec)
    assert float(np.linalg.norm(unit)) == pytest.approx(1.0, abs=1e-5)

    zero_unit = l2_normalize(np.zeros(384, dtype=np.float32))
    assert float(np.linalg.norm(zero_unit)) == 0.0

    v1 = [1.0] + [0.0] * 383
    v2 = [0.0, 1.0] + [0.0] * 382
    mean_vec = DinoV2Embedder.embed_mean([v1, v2], expected_dim=384)
    assert len(mean_vec) == 384
    assert float(np.linalg.norm(mean_vec)) == pytest.approx(1.0, abs=1e-5)


def test_embedder_dimension_contract() -> None:
    raw_384 = np.arange(1, 385, dtype=np.float32).reshape(1, 384)
    embedder_ok = DinoV2Embedder(session=_StubOnnxSession(raw_384))
    vec = embedder_ok.embed(_make_sharp_mechanical_image())

    assert len(vec) == 384
    assert float(np.linalg.norm(vec)) == pytest.approx(1.0, abs=1e-5)

    raw_768 = np.ones((1, 768), dtype=np.float32)
    embedder_bad = DinoV2Embedder(session=_StubOnnxSession(raw_768))
    with pytest.raises(RuntimeError, match="Expected DINOv2 output shape"):
        embedder_bad.embed(_make_sharp_mechanical_image())


def test_segmenter_fallback_and_registry_graceful_startup() -> None:
    segmenter = FastSamSegmenter(model_path=None)
    assert segmenter.is_loaded is False

    img = np.zeros((200, 300, 3), dtype=np.uint8)
    cropped, mode = segmenter.crop_primary_object(img)
    assert mode == "center_crop_fallback"
    assert cropped.shape[:2] == (150, 150)

    registry = VisionRegistry()
    status = registry.load_models(
        Settings(
            DINOV2_MODEL_PATH="weights/nonexistent_dinov2.onnx",
            FASTSAM_MODEL_PATH="weights/nonexistent_fastsam.onnx",
        )
    )
    assert status == {"dinov2": False, "fastsam": False}

    with pytest.raises(ModelNotLoadedError):
        registry.require_embedder()

    with TestClient(app) as client:
        resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.json()["models_detail"] == {"dinov2": False, "fastsam": False}


def test_export_script_compiles_cleanly() -> None:
    export_script = SERVICE_ROOT / "scripts" / "export_models.py"
    py_compile.compile(str(export_script), doraise=True)


def test_runtime_slim_no_torch_in_app_or_requirements() -> None:
    reqs = (SERVICE_ROOT / "requirements.txt").read_text(encoding="utf-8").lower()
    assert "torch" not in reqs

    for py_file in (SERVICE_ROOT / "app").rglob("*.py"):
        content = py_file.read_text(encoding="utf-8").lower()
        assert "import torch" not in content
        assert "from torch" not in content

