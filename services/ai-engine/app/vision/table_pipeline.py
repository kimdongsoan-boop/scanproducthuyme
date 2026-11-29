import base64
from dataclasses import dataclass

import cv2
import numpy as np

from app.schemas import BoundingBoxNorm, RotatedBoxNorm, TableDetectionItem
from app.vision.embedder import DinoV2Embedder
from app.vision.preprocess import apply_clahe

# ── Shared A4 ArUco Mat Geometry Constants (Single Source of Truth) ──
A4_WIDTH_MM = 210.0
A4_HEIGHT_MM = 297.0
WARP_PX_PER_MM = 5.0
WARP_WIDTH_PX = int(round(A4_WIDTH_MM * WARP_PX_PER_MM))    # 1050 px
WARP_HEIGHT_PX = int(round(A4_HEIGHT_MM * WARP_PX_PER_MM))  # 1485 px

ARUCO_MARGIN_MM = 15.0
ARUCO_SIZE_MM = 20.0
ARUCO_QUIET_ZONE_MM = 3.0
ARUCO_EXCLUSION_MM = ARUCO_MARGIN_MM + ARUCO_SIZE_MM + ARUCO_QUIET_ZONE_MM + 4.0  # 42.0 mm
OUTER_BORDER_EXCLUSION_MM = 12.0

# Centers in mm: ID 0 (TL), ID 1 (TR), ID 2 (BR), ID 3 (BL)
ARUCO_MARKER_CENTERS_MM: dict[int, tuple[float, float]] = {
    0: (ARUCO_MARGIN_MM + ARUCO_SIZE_MM / 2.0, ARUCO_MARGIN_MM + ARUCO_SIZE_MM / 2.0),  # (25.0, 25.0)
    1: (A4_WIDTH_MM - ARUCO_MARGIN_MM - ARUCO_SIZE_MM / 2.0, ARUCO_MARGIN_MM + ARUCO_SIZE_MM / 2.0),  # (185.0, 25.0)
    2: (A4_WIDTH_MM - ARUCO_MARGIN_MM - ARUCO_SIZE_MM / 2.0, A4_HEIGHT_MM - ARUCO_MARGIN_MM - ARUCO_SIZE_MM / 2.0),  # (185.0, 272.0)
    3: (ARUCO_MARGIN_MM + ARUCO_SIZE_MM / 2.0, A4_HEIGHT_MM - ARUCO_MARGIN_MM - ARUCO_SIZE_MM / 2.0),  # (25.0, 272.0)
}
REQUIRED_MARKER_IDS: tuple[int, ...] = (0, 1, 2, 3)

MIN_PART_SIDE_MM = 3.0
MIN_PART_AREA_MM2 = 15.0
MAX_PART_AREA_RATIO = 0.60
CROP_PADDING_RATIO = 0.12
WARPED_PREVIEW_MAX_EDGE_PX = 800
WARPED_PREVIEW_JPEG_QUALITY = 75

_ARUCO_DICT_MAP: dict[str, int] = {
    "DICT_4X4_50": cv2.aruco.DICT_4X4_50,
    "DICT_4X4_100": cv2.aruco.DICT_4X4_100,
    "DICT_5X5_50": cv2.aruco.DICT_5X5_50,
    "DICT_6X6_50": cv2.aruco.DICT_6X6_50,
}


class ArucoNotFoundError(RuntimeError):
    """Raised when fewer than the 4 required A4 ArUco corner markers are detected."""

    def __init__(self, detected_marker_ids: list[int]) -> None:
        self.detected_marker_ids = detected_marker_ids
        super().__init__(
            f"Chỉ phát hiện {len(detected_marker_ids)}/4 mã ArUco chuẩn "
            f"(thấy IDs: {detected_marker_ids}). Hãy đảm bảo cả 4 góc thảm A4 nằm trong khung hình."
        )


@dataclass
class TableAnalysisResult:
    aruco_detected: bool
    aruco_markers_found: int
    detected_marker_ids: list[int]
    pixel_per_mm: float | None
    detections: list[TableDetectionItem]
    warped_image_base64: str


def _marker_projective_center(corners_4x2: np.ndarray) -> tuple[float, float]:
    """Compute projective center of a 4-corner marker via diagonal intersection."""
    p0, p1, p2, p3 = corners_4x2[0], corners_4x2[1], corners_4x2[2], corners_4x2[3]
    a1 = p2[1] - p0[1]
    b1 = p0[0] - p2[0]
    c1 = a1 * p0[0] + b1 * p0[1]

    a2 = p3[1] - p1[1]
    b2 = p1[0] - p3[0]
    c2 = a2 * p1[0] + b2 * p1[1]

    det = a1 * b2 - a2 * b1
    if abs(det) < 1e-6:
        mean_pt = corners_4x2.mean(axis=0)
        return float(mean_pt[0]), float(mean_pt[1])

    cx = (b2 * c1 - b1 * c2) / det
    cy = (a1 * c2 - a2 * c1) / det
    return float(cx), float(cy)


def detect_and_warp_a4(
    image_bgr: np.ndarray,
    aruco_dict_name: str = "DICT_4X4_50",
) -> tuple[np.ndarray, list[int]]:
    """Detect the 4 A4 ArUco markers (IDs 0..3) and warp perspective to 1050x1485 px."""
    dict_id = _ARUCO_DICT_MAP.get(aruco_dict_name, cv2.aruco.DICT_4X4_50)
    dictionary = cv2.aruco.getPredefinedDictionary(dict_id)
    detector_params = cv2.aruco.DetectorParameters()
    detector = cv2.aruco.ArucoDetector(dictionary, detector_params)

    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    corners, ids, _rejected = detector.detectMarkers(gray)

    if ids is None or len(ids) == 0:
        raise ArucoNotFoundError([])

    detected_map: dict[int, tuple[float, float]] = {}
    for corner_arr, marker_id_arr in zip(corners, ids.flatten()):
        marker_id = int(marker_id_arr)
        if marker_id in ARUCO_MARKER_CENTERS_MM and marker_id not in detected_map:
            detected_map[marker_id] = _marker_projective_center(corner_arr[0])

    found_ids = sorted(detected_map.keys())
    if any(req_id not in detected_map for req_id in REQUIRED_MARKER_IDS):
        raise ArucoNotFoundError(found_ids)

    src_pts = np.array(
        [detected_map[mid] for mid in REQUIRED_MARKER_IDS], dtype=np.float32
    )
    dst_pts = np.array(
        [
            [
                ARUCO_MARKER_CENTERS_MM[mid][0] * WARP_PX_PER_MM,
                ARUCO_MARKER_CENTERS_MM[mid][1] * WARP_PX_PER_MM,
            ]
            for mid in REQUIRED_MARKER_IDS
        ],
        dtype=np.float32,
    )

    homography = cv2.getPerspectiveTransform(src_pts, dst_pts)
    warped = cv2.warpPerspective(
        image_bgr,
        homography,
        (WARP_WIDTH_PX, WARP_HEIGHT_PX),
        flags=cv2.INTER_LINEAR,
    )
    return warped, found_ids


def _build_workspace_mask(width: int, height: int, px_per_mm: float | None) -> np.ndarray:
    """Create binary mask (255 = scannable ROI, 0 = excluded border & ArUco corners)."""
    mask = np.full((height, width), 255, dtype=np.uint8)
    if px_per_mm is None:
        return mask

    edge_px = int(round(OUTER_BORDER_EXCLUSION_MM * px_per_mm))
    corner_px = int(round(ARUCO_EXCLUSION_MM * px_per_mm))

    # Exclude outer perimeter of A4 mat
    mask[:edge_px, :] = 0
    mask[height - edge_px :, :] = 0
    mask[:, :edge_px] = 0
    mask[:, width - edge_px :] = 0

    # Exclude the 4 ArUco marker corner zones
    mask[:corner_px, :corner_px] = 0
    mask[:corner_px, width - corner_px :] = 0
    mask[height - corner_px :, width - corner_px :] = 0
    mask[height - corner_px :, :corner_px] = 0

    return mask


def _segment_part_contours(
    roi_bgr: np.ndarray,
    workspace_mask: np.ndarray,
    enable_clahe: bool,
    px_per_mm: float | None,
) -> tuple[np.ndarray, list[np.ndarray]]:
    """Enhance lighting with CLAHE, segment foreground objects, and return filtered contours."""
    height, width = roi_bgr.shape[:2]

    # Fill excluded regions with workspace median color to avoid artificial borders
    active_pixels = roi_bgr[workspace_mask > 0]
    median_bgr = (
        np.median(active_pixels, axis=0).astype(np.uint8)
        if active_pixels.size > 0
        else np.array([45, 45, 45], dtype=np.uint8)
    )
    clean_bgr = roi_bgr.copy()
    clean_bgr[workspace_mask == 0] = median_bgr

    enhanced_bgr = apply_clahe(clean_bgr) if enable_clahe else clean_bgr
    gray = cv2.cvtColor(enhanced_bgr, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)

    # Determine background polarity from active workspace pixels
    bg_median = float(np.median(blurred[workspace_mask > 0])) if np.any(workspace_mask > 0) else float(np.median(blurred))
    thresh_type = cv2.THRESH_BINARY if bg_median < 128.0 else cv2.THRESH_BINARY_INV
    c_offset = -12 if bg_median < 128.0 else 12

    adaptive_bin = cv2.adaptiveThreshold(
        blurred,
        255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        thresh_type,
        blockSize=251,
        C=c_offset,
    )
    _, otsu_bin = cv2.threshold(blurred, 0, 255, thresh_type + cv2.THRESH_OTSU)

    # Combine adaptive + Otsu when contrast is clear, falling back smoothly on uneven lighting
    fg_std = float(np.std(blurred[workspace_mask > 0])) if np.any(workspace_mask > 0) else float(np.std(blurred))
    binary = cv2.bitwise_and(adaptive_bin, otsu_bin) if fg_std > 12.0 else adaptive_bin
    binary[workspace_mask == 0] = 0

    close_kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    open_kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    cleaned = cv2.morphologyEx(binary, cv2.MORPH_CLOSE, close_kernel)
    cleaned = cv2.morphologyEx(cleaned, cv2.MORPH_OPEN, open_kernel)
    cleaned[workspace_mask == 0] = 0

    contours, _ = cv2.findContours(cleaned, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    table_area = float(height * width)
    max_area_px = table_area * MAX_PART_AREA_RATIO
    min_area_px = (
        MIN_PART_AREA_MM2 * (px_per_mm**2)
        if px_per_mm is not None
        else table_area * 0.002
    )
    min_side_px = (
        MIN_PART_SIDE_MM * px_per_mm if px_per_mm is not None else 12.0
    )

    valid: list[np.ndarray] = []
    for cnt in contours:
        area = cv2.contourArea(cnt)
        if area < min_area_px or area > max_area_px:
            continue
        _center, (w_px, h_px), _angle = cv2.minAreaRect(cnt)
        if min(w_px, h_px) < min_side_px:
            continue
        valid.append(cnt)

    return enhanced_bgr, valid


def _encode_warped_preview(image_bgr: np.ndarray) -> str:
    """Resize warped table image to max 800px and encode as base64 JPEG."""
    height, width = image_bgr.shape[:2]
    max_edge = max(height, width)
    if max_edge > WARPED_PREVIEW_MAX_EDGE_PX:
        scale = WARPED_PREVIEW_MAX_EDGE_PX / float(max_edge)
        new_w = max(1, int(round(width * scale)))
        new_h = max(1, int(round(height * scale)))
        resized = cv2.resize(image_bgr, (new_w, new_h), interpolation=cv2.INTER_AREA)
    else:
        resized = image_bgr

    ok, encoded = cv2.imencode(
        ".jpg",
        resized,
        [int(cv2.IMWRITE_JPEG_QUALITY), WARPED_PREVIEW_JPEG_QUALITY],
    )
    if not ok:
        raise RuntimeError("Failed to encode warped table preview image.")
    return base64.b64encode(encoded.tobytes()).decode("ascii")


def analyze_table_image(
    image_bgr: np.ndarray,
    embedder: DinoV2Embedder,
    *,
    use_aruco: bool = True,
    enable_clahe: bool = True,
    aruco_dict_name: str = "DICT_4X4_50",
) -> TableAnalysisResult:
    """Run full table analysis: ArUco homography, contour segmentation, mm sizing, and 384-dim embeddings."""
    if use_aruco:
        warped_bgr, detected_ids = detect_and_warp_a4(image_bgr, aruco_dict_name)
        px_per_mm: float | None = WARP_PX_PER_MM
        aruco_detected = True
        aruco_markers_found = len(detected_ids)
    else:
        warped_bgr = image_bgr
        detected_ids = []
        px_per_mm = None
        aruco_detected = False
        aruco_markers_found = 0

    height, width = warped_bgr.shape[:2]
    workspace_mask = _build_workspace_mask(width, height, px_per_mm)
    enhanced_bgr, contours = _segment_part_contours(
        warped_bgr,
        workspace_mask,
        enable_clahe=enable_clahe,
        px_per_mm=px_per_mm,
    )

    # Sort contours deterministically top-to-bottom, left-to-right
    sortable: list[tuple[float, float, np.ndarray, tuple]] = []
    for cnt in contours:
        rect = cv2.minAreaRect(cnt)
        (cx, cy), _dims, _angle = rect
        sortable.append((round(cy / 40.0), cx, cnt, rect))
    sortable.sort(key=lambda item: (item[0], item[1]))

    detections: list[TableDetectionItem] = []
    for idx, (_row_band, _cx_sort, _cnt, rect) in enumerate(sortable, start=1):
        (cx, cy), (w_px, h_px), angle = rect
        box_pts = cv2.boxPoints(rect)

        x_min_px = float(np.min(box_pts[:, 0]))
        y_min_px = float(np.min(box_pts[:, 1]))
        x_max_px = float(np.max(box_pts[:, 0]))
        y_max_px = float(np.max(box_pts[:, 1]))

        pad_x = max(2.0, (x_max_px - x_min_px) * CROP_PADDING_RATIO)
        pad_y = max(2.0, (y_max_px - y_min_px) * CROP_PADDING_RATIO)

        crop_x1 = max(0, int(np.floor(x_min_px - pad_x)))
        crop_y1 = max(0, int(np.floor(y_min_px - pad_y)))
        crop_x2 = min(width, int(np.ceil(x_max_px + pad_x)))
        crop_y2 = min(height, int(np.ceil(y_max_px + pad_y)))

        if crop_x2 <= crop_x1 or crop_y2 <= crop_y1:
            continue

        crop_bgr = enhanced_bgr[crop_y1:crop_y2, crop_x1:crop_x2]
        embedding = embedder.embed(crop_bgr)

        if px_per_mm is not None:
            length_mm: float | None = round(max(w_px, h_px) / px_per_mm, 1)
            width_mm: float | None = round(min(w_px, h_px) / px_per_mm, 1)
        else:
            length_mm = None
            width_mm = None

        bbox_norm = BoundingBoxNorm(
            x_min=round(max(0.0, min(1.0, x_min_px / float(width))), 4),
            y_min=round(max(0.0, min(1.0, y_min_px / float(height))), 4),
            x_max=round(max(0.0, min(1.0, x_max_px / float(width))), 4),
            y_max=round(max(0.0, min(1.0, y_max_px / float(height))), 4),
        )
        rotated_box_norm = RotatedBoxNorm(
            cx=round(max(0.0, min(1.0, cx / float(width))), 4),
            cy=round(max(0.0, min(1.0, cy / float(height))), 4),
            width=round(max(0.0, min(1.0, w_px / float(width))), 4),
            height=round(max(0.0, min(1.0, h_px / float(height))), 4),
            angle=round(float(angle), 2),
        )

        detections.append(
            TableDetectionItem(
                det_id=idx,
                bbox_norm=bbox_norm,
                rotated_box_norm=rotated_box_norm,
                length_mm=length_mm,
                width_mm=width_mm,
                embedding=embedding,
            )
        )

    warped_image_base64 = _encode_warped_preview(warped_bgr)

    return TableAnalysisResult(
        aruco_detected=aruco_detected,
        aruco_markers_found=aruco_markers_found,
        detected_marker_ids=detected_ids,
        pixel_per_mm=px_per_mm,
        detections=detections,
        warped_image_base64=warped_image_base64,
    )
