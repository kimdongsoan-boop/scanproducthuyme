import cv2
import numpy as np

IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)
PAD_RGB = (124, 116, 104)


def decode_image_bytes(raw_bytes: bytes) -> np.ndarray:
    """Decode encoded image bytes into an OpenCV BGR uint8 array."""
    if not raw_bytes:
        raise ValueError("INVALID_IMAGE: empty image payload")

    np_buffer = np.frombuffer(raw_bytes, dtype=np.uint8)
    image_bgr = cv2.imdecode(np_buffer, cv2.IMREAD_COLOR)
    if (
        image_bgr is None
        or image_bgr.size == 0
        or image_bgr.ndim != 3
        or image_bgr.shape[0] < 16
        or image_bgr.shape[1] < 16
    ):
        raise ValueError("INVALID_IMAGE: unable to decode valid image dimensions")

    return image_bgr


def compute_blur_score(image_bgr: np.ndarray) -> float:
    """Compute Laplacian variance sharpness score (higher means sharper)."""
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


def is_image_blurry(blur_score: float, threshold: float) -> bool:
    """Return True when the Laplacian blur score is below threshold."""
    return blur_score < threshold


def compute_glare_ratio(image_bgr: np.ndarray, bright_threshold: int = 250) -> float:
    """Compute fraction of blown-out pixels on the LAB lightness channel."""
    lab = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2LAB)
    l_channel = lab[:, :, 0]
    return float(np.mean(l_channel >= bright_threshold))


def apply_clahe(
    image_bgr: np.ndarray,
    clip_limit: float = 2.0,
    tile_grid_size: tuple[int, int] = (8, 8),
) -> np.ndarray:
    """Apply CLAHE on the LAB lightness channel to reduce metallic glare."""
    lab = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2LAB)
    l_channel, a_channel, b_channel = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=clip_limit, tileGridSize=tile_grid_size)
    l_equalized = clahe.apply(l_channel)
    merged_lab = cv2.merge((l_equalized, a_channel, b_channel))
    return cv2.cvtColor(merged_lab, cv2.COLOR_LAB2BGR)


def prepare_dinov2_tensor(image_bgr: np.ndarray, size: int = 224) -> np.ndarray:
    """Resize preserving aspect ratio, pad to square, and normalize to NCHW float32."""
    rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
    height, width = rgb.shape[:2]

    scale = size / max(height, width)
    new_width = max(1, int(round(width * scale)))
    new_height = max(1, int(round(height * scale)))

    interp = cv2.INTER_AREA if scale < 1.0 else cv2.INTER_LINEAR
    resized = cv2.resize(rgb, (new_width, new_height), interpolation=interp)

    canvas = np.full((size, size, 3), PAD_RGB, dtype=np.uint8)
    y_offset = (size - new_height) // 2
    x_offset = (size - new_width) // 2
    canvas[y_offset : y_offset + new_height, x_offset : x_offset + new_width] = (
        resized
    )

    normalized = (canvas.astype(np.float32) / 255.0 - IMAGENET_MEAN) / IMAGENET_STD
    chw = np.transpose(normalized, (2, 0, 1))
    return np.ascontiguousarray(np.expand_dims(chw, axis=0), dtype=np.float32)


def l2_normalize(vector: np.ndarray) -> np.ndarray:
    """Safely L2-normalize a 1D vector without dividing by zero."""
    arr = np.asarray(vector, dtype=np.float32).reshape(-1)
    norm = float(np.linalg.norm(arr))
    if norm <= 1e-12:
        return np.zeros_like(arr, dtype=np.float32)
    return (arr / norm).astype(np.float32)
