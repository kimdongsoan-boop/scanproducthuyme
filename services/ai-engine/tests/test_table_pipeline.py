import base64
from pathlib import Path
from types import SimpleNamespace

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app
from app.schemas import AnalyzeTableResponse
from app.vision.embedder import DinoV2Embedder
from app.vision.table_pipeline import (
    A4_HEIGHT_MM,
    A4_WIDTH_MM,
    ARUCO_MARKER_CENTERS_MM,
    ARUCO_QUIET_ZONE_MM,
    ARUCO_SIZE_MM,
    REQUIRED_MARKER_IDS,
    WARP_PX_PER_MM,
)
from scripts.generate_aruco_mat import (
    A4_300DPI_HEIGHT_PX,
    A4_300DPI_WIDTH_PX,
    generate_aruco_mat,
)


def _encode_jpeg(image_bgr: np.ndarray, quality: int = 95) -> bytes:
    ok, encoded = cv2.imencode(".jpg", image_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    assert ok is True
    return encoded.tobytes()


class _StubOnnxSession384:
    """Test-only stub returning deterministic L2-compatible 384-dim embeddings."""

    def get_inputs(self) -> list[SimpleNamespace]:
        return [SimpleNamespace(name="pixel_values", shape=[1, 3, 224, 224])]

    def run(
        self, _output_names: None, feed: dict[str, np.ndarray]
    ) -> list[np.ndarray]:
        tensor = feed["pixel_values"]
        mean_val = float(np.mean(tensor))
        vec = np.linspace(1.0 + mean_val, 2.0 + mean_val, 384, dtype=np.float32).reshape(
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


def _draw_rotated_rect_mm(
    canvas: np.ndarray,
    center_mm: tuple[float, float],
    length_mm: float,
    width_mm: float,
    angle_deg: float,
    px_per_mm: float,
    color: tuple[int, int, int] = (210, 210, 210),
) -> None:
    cx = center_mm[0] * px_per_mm
    cy = center_mm[1] * px_per_mm
    rect = ((cx, cy), (length_mm * px_per_mm, width_mm * px_per_mm), angle_deg)
    pts = np.int32(np.round(cv2.boxPoints(rect)))
    cv2.fillPoly(canvas, [pts], color)


def _build_synthetic_table_scene(
    with_aruco: bool = True,
    with_parts: bool = True,
    tilt: bool = True,
) -> np.ndarray:
    """Create a synthetic A4 dark mat with 4 ArUco markers and 3 known mechanical shapes."""
    px_per_mm = WARP_PX_PER_MM  # 5.0 px/mm -> 1050x1485
    w_px = int(round(A4_WIDTH_MM * px_per_mm))
    h_px = int(round(A4_HEIGHT_MM * px_per_mm))

    mat = np.full((h_px, w_px, 3), (42, 38, 34), dtype=np.uint8)

    if with_aruco:
        dictionary = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
        marker_px = int(round(ARUCO_SIZE_MM * px_per_mm))
        quiet_px = int(round(ARUCO_QUIET_ZONE_MM * px_per_mm))
        for marker_id in REQUIRED_MARKER_IDS:
            cx_mm, cy_mm = ARUCO_MARKER_CENTERS_MM[marker_id]
            cx = int(round(cx_mm * px_per_mm))
            cy = int(round(cy_mm * px_per_mm))
            half = marker_px // 2
            x1, y1 = cx - half, cy - half
            x2, y2 = x1 + marker_px, y1 + marker_px
            cv2.rectangle(
                mat,
                (x1 - quiet_px, y1 - quiet_px),
                (x2 + quiet_px, y2 + quiet_px),
                (255, 255, 255),
                -1,
            )
            marker_img = cv2.aruco.generateImageMarker(dictionary, marker_id, marker_px)
            mat[y1:y2, x1:x2] = cv2.cvtColor(marker_img, cv2.COLOR_GRAY2BGR)

    if with_parts:
        # Part 1: 40mm x 10mm rotated 30 degrees (bolt M10x40)
        _draw_rotated_rect_mm(mat, (75.0, 90.0), 40.0, 10.0, 30.0, px_per_mm, (220, 220, 220))
        # Part 2: 30mm diameter circle (bearing)
        cv2.circle(
            mat,
            (int(round(145.0 * px_per_mm)), int(round(150.0 * px_per_mm))),
            int(round(15.0 * px_per_mm)),
            (205, 205, 205),
            -1,
        )
        # Part 3: 25mm x 15mm rectangle (bracket/nut)
        _draw_rotated_rect_mm(mat, (85.0, 215.0), 25.0, 15.0, -15.0, px_per_mm, (215, 215, 215))

    if not tilt:
        return mat

    # Simulate tilted phone camera framing over a neutral table
    out_w, out_h = 1100, 1450
    src = np.array(
        [[0, 0], [w_px - 1, 0], [w_px - 1, h_px - 1], [0, h_px - 1]],
        dtype=np.float32,
    )
    dst = np.array(
        [[110, 90], [970, 125], [1025, 1340], [75, 1315]],
        dtype=np.float32,
    )
    matrix = cv2.getPerspectiveTransform(src, dst)
    camera_view = cv2.warpPerspective(
        mat,
        matrix,
        (out_w, out_h),
        borderValue=(90, 85, 80),
    )
    return camera_view


def test_analyze_table_auth_and_offline_guards(auth_headers: dict[str, str]) -> None:
    sample = _encode_jpeg(_build_synthetic_table_scene(tilt=False))
    with TestClient(app) as client:
        unauth = client.post(
            "/ai/v1/analyze-table",
            files={"image": ("table.jpg", sample, "image/jpeg")},
        )
        offline = client.post(
            "/ai/v1/analyze-table",
            headers=auth_headers,
            files={"image": ("table.jpg", sample, "image/jpeg")},
        )

    assert unauth.status_code == 401
    assert unauth.json()["error_code"] == "UNAUTHORIZED"
    assert offline.status_code == 503
    assert offline.json()["error_code"] == "AI_OFFLINE"


def test_analyze_table_rejects_blurry_image(auth_headers: dict[str, str]) -> None:
    sharp = _build_synthetic_table_scene(tilt=False)
    blurry = cv2.GaussianBlur(sharp, (51, 51), 18.0)
    payload = _encode_jpeg(blurry)

    with TestClient(app) as client:
        _install_stub_embedder(client)
        resp = client.post(
            "/ai/v1/analyze-table",
            headers=auth_headers,
            files={"image": ("blurry.jpg", payload, "image/jpeg")},
        )

    assert resp.status_code == 400
    assert resp.json()["error_code"] == "BLURRY_IMAGE"


def test_analyze_table_missing_aruco_returns_422(auth_headers: dict[str, str]) -> None:
    no_aruco_scene = _build_synthetic_table_scene(with_aruco=False, with_parts=True, tilt=False)
    payload = _encode_jpeg(no_aruco_scene)

    with TestClient(app) as client:
        _install_stub_embedder(client)
        resp = client.post(
            "/ai/v1/analyze-table",
            headers=auth_headers,
            files={"image": ("no_aruco.jpg", payload, "image/jpeg")},
            data={"use_aruco": "true"},
        )

    assert resp.status_code == 422
    data = resp.json()
    assert data["error_code"] == "ARUCO_NOT_FOUND"
    assert data["error"]["details"]["markers_required"] == 4


def test_analyze_table_homography_and_mm_accuracy(auth_headers: dict[str, str]) -> None:
    scene = _build_synthetic_table_scene(with_aruco=True, with_parts=True, tilt=True)
    payload = _encode_jpeg(scene, quality=95)

    with TestClient(app) as client:
        _install_stub_embedder(client)
        resp = client.post(
            "/ai/v1/analyze-table",
            headers=auth_headers,
            files={"image": ("tilted_table.jpg", payload, "image/jpeg")},
            data={"use_aruco": "true"},
        )

    assert resp.status_code == 200
    parsed = AnalyzeTableResponse.model_validate(resp.json())
    assert parsed.aruco_detected is True
    assert parsed.aruco_markers_found == 4
    assert parsed.detected_marker_ids == [0, 1, 2, 3]
    assert parsed.pixel_per_mm == pytest.approx(5.0, abs=1e-4)
    assert len(parsed.detections) == 3

    # Verify normalized coordinates, 384-dim L2 vectors, and < ±1.5mm accuracy
    measured_pairs: list[tuple[float, float]] = []
    for det in parsed.detections:
        assert det.length_mm is not None and det.width_mm is not None
        assert 0.0 <= det.bbox_norm.x_min < det.bbox_norm.x_max <= 1.0
        assert 0.0 <= det.bbox_norm.y_min < det.bbox_norm.y_max <= 1.0
        assert len(det.embedding) == 384
        assert float(np.linalg.norm(det.embedding)) == pytest.approx(1.0, abs=1e-5)
        measured_pairs.append((det.length_mm, det.width_mm))

    expected_pairs = [(40.0, 10.0), (30.0, 30.0), (25.0, 15.0)]
    for exp_len, exp_wid in expected_pairs:
        closest = min(
            measured_pairs,
            key=lambda m: abs(m[0] - exp_len) + abs(m[1] - exp_wid),
        )
        assert abs(closest[0] - exp_len) < 1.5, f"Length mismatch: {closest} vs {(exp_len, exp_wid)}"
        assert abs(closest[1] - exp_wid) < 1.5, f"Width mismatch: {closest} vs {(exp_len, exp_wid)}"

    # Verify warped_image_base64 decodes as valid JPEG
    warped_bytes = base64.b64decode(parsed.warped_image_base64)
    assert warped_bytes[:3] == b"\xff\xd8\xff"


def test_generate_aruco_mat_and_zero_false_positives(
    tmp_path: Path, auth_headers: dict[str, str]
) -> None:
    mat_path = tmp_path / "aruco_mat_a4_300dpi.png"
    generated = generate_aruco_mat(mat_path)
    assert generated.is_file()

    mat_img = cv2.imread(str(generated))
    assert mat_img is not None
    assert mat_img.shape == (A4_300DPI_HEIGHT_PX, A4_300DPI_WIDTH_PX, 3)

    dictionary = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
    detector = cv2.aruco.ArucoDetector(dictionary, cv2.aruco.DetectorParameters())
    _corners, ids, _ = detector.detectMarkers(cv2.cvtColor(mat_img, cv2.COLOR_BGR2GRAY))
    assert ids is not None
    assert sorted(int(x) for x in ids.flatten()) == [0, 1, 2, 3]

    # Downscale to mobile upload size (~800px) and verify empty mat produces 0 false detections
    resized_mat = cv2.resize(mat_img, (566, 800), interpolation=cv2.INTER_AREA)
    payload = _encode_jpeg(resized_mat, quality=90)
    with TestClient(app) as client:
        _install_stub_embedder(client)
        resp = client.post(
            "/ai/v1/analyze-table",
            headers=auth_headers,
            files={"image": ("empty_mat.jpg", payload, "image/jpeg")},
            data={"use_aruco": "true"},
        )

    assert resp.status_code == 200
    parsed = AnalyzeTableResponse.model_validate(resp.json())
    assert parsed.aruco_detected is True
    assert parsed.detected_marker_ids == [0, 1, 2, 3]
    assert parsed.detections == []


def test_analyze_table_without_aruco_mode(auth_headers: dict[str, str]) -> None:
    scene = _build_synthetic_table_scene(with_aruco=False, with_parts=True, tilt=False)
    payload = _encode_jpeg(scene, quality=95)

    with TestClient(app) as client:
        _install_stub_embedder(client)
        resp = client.post(
            "/ai/v1/analyze-table",
            headers=auth_headers,
            files={"image": ("no_aruco_mode.jpg", payload, "image/jpeg")},
            data={"use_aruco": "false"},
        )

    assert resp.status_code == 200
    parsed = AnalyzeTableResponse.model_validate(resp.json())
    assert parsed.aruco_detected is False
    assert parsed.aruco_markers_found == 0
    assert parsed.pixel_per_mm is None
    assert len(parsed.detections) == 3
    for det in parsed.detections:
        assert det.length_mm is None
        assert det.width_mm is None
        assert len(det.embedding) == 384
