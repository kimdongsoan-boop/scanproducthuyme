from pathlib import Path
from typing import Any

import cv2
import numpy as np
import onnxruntime as ort

from app.vision.embedder import select_onnx_providers


class FastSamSegmenter:
    """Class-agnostic foreground object cropper with deterministic center-crop fallback."""

    def __init__(
        self,
        model_path: str | Path | None = None,
        input_size: int = 640,
        session: Any = None,
    ) -> None:
        self._input_size = input_size
        self._session: Any = None
        self._input_name: str | None = None

        if session is not None:
            self._session = session
        elif model_path is not None:
            resolved = Path(model_path)
            if resolved.is_file():
                self._session = ort.InferenceSession(
                    str(resolved),
                    providers=select_onnx_providers(),
                )

        if self._session is not None:
            inputs = self._session.get_inputs()
            self._input_name = inputs[0].name
            if (
                len(inputs[0].shape) == 4
                and isinstance(inputs[0].shape[2], int)
                and inputs[0].shape[2] > 0
            ):
                self._input_size = int(inputs[0].shape[2])

    @property
    def is_loaded(self) -> bool:
        return self._session is not None

    @staticmethod
    def _center_crop(image_bgr: np.ndarray, ratio: float = 0.75) -> np.ndarray:
        """Deterministic fallback crop around 75% of the short image edge."""
        height, width = image_bgr.shape[:2]
        crop_side = max(1, int(round(min(height, width) * ratio)))
        y1 = max(0, (height - crop_side) // 2)
        x1 = max(0, (width - crop_side) // 2)
        y2 = min(height, y1 + crop_side)
        x2 = min(width, x1 + crop_side)
        return image_bgr[y1:y2, x1:x2].copy()

    def _extract_center_box(
        self, image_bgr: np.ndarray
    ) -> tuple[int, int, int, int] | None:
        """Run ONNX segmentation model and return the most central foreground bbox."""
        if self._session is None or self._input_name is None:
            return None

        height, width = image_bgr.shape[:2]
        rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
        resized = cv2.resize(
            rgb,
            (self._input_size, self._input_size),
            interpolation=cv2.INTER_LINEAR,
        )
        chw = np.transpose(resized.astype(np.float32) / 255.0, (2, 0, 1))
        tensor = np.ascontiguousarray(np.expand_dims(chw, axis=0), dtype=np.float32)

        outputs = self._session.run(None, {self._input_name: tensor})
        if not outputs:
            return None

        preds = np.asarray(outputs[0], dtype=np.float32)
        # Expect standard detection/segmentation tensor [1, C, N] or [1, N, C]
        if preds.ndim != 3 or preds.shape[0] != 1:
            return None

        arr = preds[0]
        if arr.shape[0] < arr.shape[1] and arr.shape[0] >= 5:
            arr = arr.T  # [N, C]

        if arr.shape[1] < 5:
            return None

        cx_all = arr[:, 0]
        cy_all = arr[:, 1]
        w_all = arr[:, 2]
        h_all = arr[:, 3]
        conf_all = arr[:, 4]

        scale_x = width / float(self._input_size)
        scale_y = height / float(self._input_size)
        frame_area = float(height * width)
        img_cx = width / 2.0
        img_cy = height / 2.0
        diag = float(np.hypot(width, height)) or 1.0

        best_score = -1.0
        best_box: tuple[int, int, int, int] | None = None

        for cx, cy, bw, bh, conf in zip(cx_all, cy_all, w_all, h_all, conf_all):
            if conf < 0.25 or bw <= 2.0 or bh <= 2.0:
                continue

            bx1 = (cx - bw / 2.0) * scale_x
            by1 = (cy - bh / 2.0) * scale_y
            bx2 = (cx + bw / 2.0) * scale_x
            by2 = (cy + bh / 2.0) * scale_y

            box_area = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
            area_ratio = box_area / frame_area
            if area_ratio < 0.01 or area_ratio > 0.95:
                continue

            center_dist = np.hypot((cx * scale_x) - img_cx, (cy * scale_y) - img_cy)
            score = float(conf) / (1.0 + (center_dist / diag) * 2.0)
            if score > best_score:
                best_score = score
                best_box = (int(bx1), int(by1), int(bx2), int(by2))

        return best_box

    def crop_primary_object(
        self, image_bgr: np.ndarray, padding_ratio: float = 0.10
    ) -> tuple[np.ndarray, str]:
        """Crop primary centered object via FastSAM-s or deterministic center-crop."""
        if self._session is None:
            return self._center_crop(image_bgr), "center_crop_fallback"

        box = self._extract_center_box(image_bgr)
        if box is None:
            return self._center_crop(image_bgr), "center_crop_fallback"

        height, width = image_bgr.shape[:2]
        x1, y1, x2, y2 = box
        pad_x = int(round((x2 - x1) * padding_ratio))
        pad_y = int(round((y2 - y1) * padding_ratio))

        cx1 = max(0, x1 - pad_x)
        cy1 = max(0, y1 - pad_y)
        cx2 = min(width, x2 + pad_x)
        cy2 = min(height, y2 + pad_y)

        if cx2 - cx1 < 16 or cy2 - cy1 < 16:
            return self._center_crop(image_bgr), "center_crop_fallback"

        return image_bgr[cy1:cy2, cx1:cx2].copy(), "fastsam"
