import base64
from types import SimpleNamespace

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app
from app.schemas import EmbedSingleResponse, ExtractSampleResponse
from app.vision.embedder import DinoV2Embedder


def _encode_jpeg(image_bgr: np.ndarray) -> bytes:
    ok, encoded = cv2.imencode(".jpg", image_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
    assert ok is True
    return encoded.tobytes()


def _make_sharp_part_image(seed: int = 0, size: int = 240) -> np.ndarray:
    img = np.full((size, size, 3), 35, dtype=np.uint8)
    for y in range(24, size - 24, 18):
        for x in range(24, size - 24, 18):
            if ((x // 18) + (y // 18) + seed) % 2 == 0:
                cv2.rectangle(img, (x, y), (x + 12, y + 12), (210, 210, 210), -1)
    cv2.circle(img, (size // 2, size // 2), 40, (240, 240, 240), 3)
    return img


def _make_blurry_image(size: int = 240) -> np.ndarray:
    sharp = _make_sharp_part_image(size=size)
    return cv2.GaussianBlur(sharp, (41, 41), 15.0)


def _make_glare_sharp_image(size: int = 240) -> np.ndarray:
    img = _make_sharp_part_image(size=size)
    # Blow out > 30% of pixels to pure white to trigger metallic glare warning
    img[0 : int(size * 0.6), 0 : int(size * 0.6)] = 255
    return img


class _StubOnnxSession384:
    """Test-only stub returning deterministic 384-dim vectors dependent on input image mean."""

    def get_inputs(self) -> list[SimpleNamespace]:
        return [SimpleNamespace(name="pixel_values", shape=[1, 3, 224, 224])]

    def run(
        self, _output_names: None, feed: dict[str, np.ndarray]
    ) -> list[np.ndarray]:
        tensor = feed["pixel_values"]
        base = float(np.mean(tensor))
        vec = np.linspace(1.0 + base, 2.0 + base, 384, dtype=np.float32).reshape(
            1, 384
        )
        return [vec]


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"X-AI-API-Key": get_settings().AI_ENGINE_API_KEY}


def _install_stub_embedder(client: TestClient) -> None:
    registry = client.app.state.vision_registry
    registry._embedder = DinoV2Embedder(session=_StubOnnxSession384())
    registry._status["dinov2"] = True
    client.app.state.models_loaded = registry.get_status()


def test_single_and_onboarding_auth_guard() -> None:
    sample = _encode_jpeg(_make_sharp_part_image())
    with TestClient(app) as client:
        r1 = client.post(
            "/ai/v1/embed-single",
            files=[("images", ("a.jpg", sample, "image/jpeg"))],
        )
        r2 = client.post(
            "/ai/v1/extract-sample",
            files={"image": ("s.jpg", sample, "image/jpeg")},
            data={"angle_tag": "top"},
        )
        r3 = client.post(
            "/ai/v1/embed-single",
            headers={"X-AI-API-Key": "invalid"},
            files=[("images", ("a.jpg", sample, "image/jpeg"))],
        )

    for resp in (r1, r2, r3):
        assert resp.status_code == 401
        assert resp.json()["error_code"] == "UNAUTHORIZED"


def test_endpoints_return_503_when_dinov2_offline(auth_headers: dict[str, str]) -> None:
    sample = _encode_jpeg(_make_sharp_part_image())
    with TestClient(app) as client:
        r1 = client.post(
            "/ai/v1/embed-single",
            headers=auth_headers,
            files=[("images", ("a.jpg", sample, "image/jpeg"))],
        )
        r2 = client.post(
            "/ai/v1/extract-sample",
            headers=auth_headers,
            files={"image": ("s.jpg", sample, "image/jpeg")},
            data={"angle_tag": "top"},
        )

    for resp in (r1, r2):
        assert resp.status_code == 503
        assert resp.json()["error_code"] == "AI_OFFLINE"


def test_embed_single_multiview_filters_blurry_frames(
    auth_headers: dict[str, str],
) -> None:
    sharp_1 = _encode_jpeg(_make_sharp_part_image(seed=0))
    blurry = _encode_jpeg(_make_blurry_image())
    sharp_2 = _encode_jpeg(_make_sharp_part_image(seed=1))

    with TestClient(app) as client:
        _install_stub_embedder(client)
        resp = client.post(
            "/ai/v1/embed-single",
            headers=auth_headers,
            files=[
                ("images", ("frame0.jpg", sharp_1, "image/jpeg")),
                ("images", ("frame1.jpg", blurry, "image/jpeg")),
                ("images", ("frame2.jpg", sharp_2, "image/jpeg")),
            ],
        )

    assert resp.status_code == 200
    parsed = EmbedSingleResponse.model_validate(resp.json())
    assert parsed.frames_accepted == 2
    assert parsed.frames_rejected == 1
    assert parsed.frames[0].accepted is True
    assert parsed.frames[1].accepted is False
    assert parsed.frames[1].embedding is None
    assert parsed.frames[2].accepted is True
    assert len(parsed.mean_embedding) == 384
    assert float(np.linalg.norm(parsed.mean_embedding)) == pytest.approx(1.0, abs=1e-5)


def test_embed_single_all_blurry_returns_400(auth_headers: dict[str, str]) -> None:
    blurry = _encode_jpeg(_make_blurry_image())

    with TestClient(app) as client:
        _install_stub_embedder(client)
        resp = client.post(
            "/ai/v1/embed-single",
            headers=auth_headers,
            files=[
                ("images", ("b0.jpg", blurry, "image/jpeg")),
                ("images", ("b1.jpg", blurry, "image/jpeg")),
            ],
        )

    assert resp.status_code == 400
    data = resp.json()
    assert data["error_code"] == "BLURRY_IMAGE"
    assert len(data["error"]["details"]["blur_scores"]) == 2


def test_embed_single_invalid_count_and_corrupt_bytes(
    auth_headers: dict[str, str],
) -> None:
    sharp = _encode_jpeg(_make_sharp_part_image())
    with TestClient(app) as client:
        _install_stub_embedder(client)

        too_many = client.post(
            "/ai/v1/embed-single",
            headers=auth_headers,
            files=[("images", (f"img{i}.jpg", sharp, "image/jpeg")) for i in range(5)],
        )
        empty = client.post("/ai/v1/embed-single", headers=auth_headers)
        corrupt = client.post(
            "/ai/v1/embed-single",
            headers=auth_headers,
            files=[("images", ("bad.jpg", b"not-a-valid-image", "image/jpeg"))],
        )

    for resp in (too_many, empty, corrupt):
        assert resp.status_code == 400
        assert resp.json()["error_code"] == "VALIDATION_ERROR"


def test_extract_sample_sharp_vs_glare_and_blur(
    auth_headers: dict[str, str],
) -> None:
    sharp = _encode_jpeg(_make_sharp_part_image())
    glare = _encode_jpeg(_make_glare_sharp_image())
    blurry = _encode_jpeg(_make_blurry_image())

    with TestClient(app) as client:
        _install_stub_embedder(client)

        ok_resp = client.post(
            "/ai/v1/extract-sample",
            headers=auth_headers,
            files={"image": ("top.jpg", sharp, "image/jpeg")},
            data={"angle_tag": "top"},
        )
        glare_resp = client.post(
            "/ai/v1/extract-sample",
            headers=auth_headers,
            files={"image": ("glare.jpg", glare, "image/jpeg")},
            data={"angle_tag": "angled_45"},
        )
        blur_resp = client.post(
            "/ai/v1/extract-sample",
            headers=auth_headers,
            files={"image": ("blur.jpg", blurry, "image/jpeg")},
            data={"angle_tag": "side"},
        )

    assert ok_resp.status_code == 200
    ok_parsed = ExtractSampleResponse.model_validate(ok_resp.json())
    assert ok_parsed.angle_tag == "top"
    assert ok_parsed.is_acceptable is True
    assert ok_parsed.quality_warnings == []
    assert ok_parsed.embedding is not None
    assert len(ok_parsed.embedding) == 384
    assert ok_parsed.crop_preview_base64 is not None
    decoded_preview = base64.b64decode(ok_parsed.crop_preview_base64)
    assert decoded_preview[:3] == b"\xff\xd8\xff"  # valid JPEG magic header

    assert glare_resp.status_code == 200
    glare_parsed = ExtractSampleResponse.model_validate(glare_resp.json())
    assert glare_parsed.is_acceptable is False
    assert glare_parsed.glare_ratio > 0.20
    assert len(glare_parsed.quality_warnings) >= 1
    assert glare_parsed.embedding is not None
    assert len(glare_parsed.embedding) == 384

    assert blur_resp.status_code == 200
    blur_parsed = ExtractSampleResponse.model_validate(blur_resp.json())
    assert blur_parsed.is_acceptable is False
    assert blur_parsed.embedding is None
    assert len(blur_parsed.quality_warnings) >= 1
