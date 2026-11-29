"""Offline dev utility to export DINOv2-small (384-dim) to ONNX and verify with ONNX Runtime.

Install export-only dependencies before running:
    pip install -r scripts/requirements-export.txt
"""

from __future__ import annotations

import argparse
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort


SERVICE_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_WEIGHTS_DIR = SERVICE_ROOT / "weights"


def verify_onnx_model(onnx_path: Path, input_size: int, expected_dim: int | None = None) -> None:
    providers = (
        ["CUDAExecutionProvider", "CPUExecutionProvider"]
        if "CUDAExecutionProvider" in ort.get_available_providers()
        else ["CPUExecutionProvider"]
    )
    session = ort.InferenceSession(str(onnx_path), providers=providers)
    input_meta = session.get_inputs()[0]
    dummy = np.random.randn(1, 3, input_size, input_size).astype(np.float32)

    start = time.perf_counter()
    outputs = session.run(None, {input_meta.name: dummy})
    elapsed_ms = (time.perf_counter() - start) * 1000.0

    out_arr = np.asarray(outputs[0])
    print(f"[verify] {onnx_path.name} providers={session.get_providers()}")
    print(f"[verify] output shape={out_arr.shape}, latency={elapsed_ms:.1f} ms")

    if expected_dim is not None and out_arr.shape != (1, expected_dim):
        raise RuntimeError(
            f"Unexpected output shape {out_arr.shape}; expected (1, {expected_dim})"
        )


def export_dinov2(output_dir: Path, opset: int) -> Path:
    import torch

    output_dir.mkdir(parents=True, exist_ok=True)
    target_path = output_dir / "dinov2_vits14.onnx"

    print("[export] Loading facebookresearch/dinov2 dinov2_vits14...")
    backbone = torch.hub.load("facebookresearch/dinov2", "dinov2_vits14")
    backbone.eval()

    class DinoV2Wrapper(torch.nn.Module):
        def __init__(self, model: torch.nn.Module) -> None:
            super().__init__()
            self.model = model

        def forward(self, pixel_values: torch.Tensor) -> torch.Tensor:
            features = self.model(pixel_values)
            return torch.nn.functional.normalize(features, p=2, dim=-1)

    wrapped = DinoV2Wrapper(backbone).eval()
    dummy_input = torch.randn(1, 3, 224, 224, dtype=torch.float32)

    print(f"[export] Exporting ONNX (opset={opset}) -> {target_path}")
    torch.onnx.export(
        wrapped,
        dummy_input,
        str(target_path),
        export_params=True,
        opset_version=opset,
        do_constant_folding=True,
        input_names=["pixel_values"],
        output_names=["embedding"],
        dynamic_axes={
            "pixel_values": {0: "batch_size"},
            "embedding": {0: "batch_size"},
        },
    )

    verify_onnx_model(target_path, input_size=224, expected_dim=384)
    return target_path


def check_fastsam(output_dir: Path) -> None:
    target_path = output_dir / "fastsam_s.onnx"
    if target_path.is_file():
        print(f"[fastsam] Found {target_path}; verifying ONNX metadata...")
        verify_onnx_model(target_path, input_size=640, expected_dim=None)
    else:
        print(
            "[fastsam] Optional weights/fastsam_s.onnx not present yet. "
            "Single-scan safely uses center_crop_fallback until fastsam_s.onnx is provided."
        )


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Export/verify ONNX weights for ScanProduct AI Engine."
    )
    parser.add_argument(
        "--model",
        choices=["dinov2", "fastsam", "all"],
        default="dinov2",
        help="Model target to export or verify.",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=DEFAULT_WEIGHTS_DIR,
        help="Destination weights directory.",
    )
    parser.add_argument(
        "--opset",
        type=int,
        default=17,
        help="ONNX opset version for export.",
    )
    args = parser.parse_args()

    if args.model in {"dinov2", "all"}:
        export_dinov2(args.output_dir, args.opset)

    if args.model in {"fastsam", "all"}:
        check_fastsam(args.output_dir)


if __name__ == "__main__":
    main()
