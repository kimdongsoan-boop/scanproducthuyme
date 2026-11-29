"""Generate a printable 300 DPI A4 ArUco calibration mat matching app/vision/table_pipeline.py."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import cv2
import numpy as np

SERVICE_ROOT = Path(__file__).resolve().parent.parent
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

from app.vision.table_pipeline import (  # noqa: E402
    A4_HEIGHT_MM,
    A4_WIDTH_MM,
    ARUCO_EXCLUSION_MM,
    ARUCO_MARKER_CENTERS_MM,
    ARUCO_QUIET_ZONE_MM,
    ARUCO_SIZE_MM,
    REQUIRED_MARKER_IDS,
)

DPI_300 = 300.0
PX_PER_MM_300DPI = DPI_300 / 25.4
A4_300DPI_WIDTH_PX = int(round(A4_WIDTH_MM * PX_PER_MM_300DPI))    # 2480
A4_300DPI_HEIGHT_PX = int(round(A4_HEIGHT_MM * PX_PER_MM_300DPI))  # 3508

MAT_BACKGROUND_BGR = (48, 42, 36)   # Matte dark charcoal/slate anti-glare
GUIDE_LINE_BGR = (64, 58, 52)       # Low-contrast dashed border (invisible to contour filter)
DEFAULT_OUTPUT = SERVICE_ROOT / "scripts" / "aruco_mat_a4_300dpi.png"


def _draw_dashed_rect(
    image: np.ndarray,
    pt1: tuple[int, int],
    pt2: tuple[int, int],
    color: tuple[int, int, int],
    thickness: int = 2,
    dash_px: int = 18,
    gap_px: int = 18,
) -> None:
    x1, y1 = pt1
    x2, y2 = pt2
    for x in range(x1, x2, dash_px + gap_px):
        cv2.line(image, (x, y1), (min(x + dash_px, x2), y1), color, thickness)
        cv2.line(image, (x, y2), (min(x + dash_px, x2), y2), color, thickness)
    for y in range(y1, y2, dash_px + gap_px):
        cv2.line(image, (x1, y), (x1, min(y + dash_px, y2)), color, thickness)
        cv2.line(image, (x2, y), (x2, min(y + dash_px, y2)), color, thickness)


def generate_aruco_mat(output_path: Path) -> Path:
    """Create a 2480x3508 (A4 300 DPI) PNG mat with DICT_4X4_50 markers 0, 1, 2, 3."""
    canvas = np.full(
        (A4_300DPI_HEIGHT_PX, A4_300DPI_WIDTH_PX, 3),
        MAT_BACKGROUND_BGR,
        dtype=np.uint8,
    )

    dictionary = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
    marker_px = int(round(ARUCO_SIZE_MM * PX_PER_MM_300DPI))
    quiet_px = int(round(ARUCO_QUIET_ZONE_MM * PX_PER_MM_300DPI))

    for marker_id in REQUIRED_MARKER_IDS:
        cx_mm, cy_mm = ARUCO_MARKER_CENTERS_MM[marker_id]
        cx_px = int(round(cx_mm * PX_PER_MM_300DPI))
        cy_px = int(round(cy_mm * PX_PER_MM_300DPI))

        half_marker = marker_px // 2
        x1 = cx_px - half_marker
        y1 = cy_px - half_marker
        x2 = x1 + marker_px
        y2 = y1 + marker_px

        # White quiet-zone pad required by ArUco detector on dark mats
        cv2.rectangle(
            canvas,
            (x1 - quiet_px, y1 - quiet_px),
            (x2 + quiet_px, y2 + quiet_px),
            (255, 255, 255),
            -1,
        )

        marker_img = cv2.aruco.generateImageMarker(dictionary, marker_id, marker_px)
        marker_bgr = cv2.cvtColor(marker_img, cv2.COLOR_GRAY2BGR)
        canvas[y1:y2, x1:x2] = marker_bgr

    # Subtle dashed guide inside scannable ROI (outside corner ArUco exclusion zones)
    roi_pad_px = int(round(ARUCO_EXCLUSION_MM * PX_PER_MM_300DPI))
    _draw_dashed_rect(
        canvas,
        (roi_pad_px, roi_pad_px),
        (A4_300DPI_WIDTH_PX - roi_pad_px, A4_300DPI_HEIGHT_PX - roi_pad_px),
        GUIDE_LINE_BGR,
    )

    # Top alignment label strictly inside outer 12mm excluded border (outside scannable ROI)
    cv2.putText(
        canvas,
        "SCANPRODUCT A4 ARUCO MAT (210x297mm) - PLACE PARTS SEPARATELY",
        (roi_pad_px + 20, int(round(8.5 * PX_PER_MM_300DPI))),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.8,
        (90, 84, 78),
        2,
        cv2.LINE_AA,
    )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    ok = cv2.imwrite(str(output_path), canvas)
    if not ok:
        raise RuntimeError(f"Failed to write ArUco mat to {output_path}")
    return output_path


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate 300 DPI A4 ArUco mat PNG for table multi-item scanning."
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT,
        help="Destination PNG file path.",
    )
    args = parser.parse_args()
    out = generate_aruco_mat(args.output)
    print(f"[aruco-mat] Generated {out} ({A4_300DPI_WIDTH_PX}x{A4_300DPI_HEIGHT_PX} px)")


if __name__ == "__main__":
    main()
