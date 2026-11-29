from __future__ import annotations

import csv
import json
from pathlib import Path

import cv2
import numpy as np

from scripts.benchmark_accuracy import (
    EmbeddedQueryRecord,
    REJECTED_LABEL,
    aggregate_multiview_votes,
    compute_threshold_sweep,
    evaluate_benchmark,
    main as benchmark_main,
)


def _unit_vec(weights: dict[int, float], dim: int = 384) -> np.ndarray:
    arr = np.zeros(dim, dtype=np.float32)
    for idx, val in weights.items():
        arr[idx] = val
    norm = float(np.linalg.norm(arr))
    return (arr / norm).astype(np.float32) if norm > 1e-12 else arr


def _write_color_image(path: Path, bgr: tuple[int, int, int]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img = np.full((64, 64, 3), bgr, dtype=np.uint8)
    # Add high-contrast pattern so Laplacian sharpness is realistic and deterministic.
    cv2.rectangle(img, (16, 16), (48, 48), (255 - bgr[0], 255 - bgr[1], 255 - bgr[2]), -1)
    assert cv2.imwrite(str(path), img)


class StubSegmenter:
    def crop_primary_object(
        self, image_bgr: np.ndarray, padding_ratio: float = 0.10
    ) -> tuple[np.ndarray, str]:
        _ = padding_ratio
        return image_bgr, "stub_crop"


class ColorChannelStubEmbedder:
    """Deterministic offline embedder mapping solid border color (BGR) to 384-dim unit vectors."""

    def embed(self, image_bgr: np.ndarray) -> list[float]:
        # Sample top-left border pixel untouched by central rectangle.
        b, g, r = [int(v) for v in image_bgr[2, 2]]
        # Encode pure families around distinct orthonormal axes, OOD onto dim 3, and noise onto mixed axes.
        if r > 200 and b < 50 and g < 50:
            # Family A: clean match
            vec = _unit_vec({0: 0.96, 10: 0.28})
        elif g > 200 and b > 140 and r > 140:
            # Slightly noisy Family A angle (2nd-best lean or mild blur)
            vec = _unit_vec({0: 0.85, 1: 0.52})
        elif g > 200 and r < 50 and b < 50:
            # Family B: clean match
            vec = _unit_vec({1: 0.98, 11: 0.20})
        elif b > 200 and r < 50 and g < 50:
            # Family C: clean match
            vec = _unit_vec({2: 0.98, 12: 0.20})
        elif r > 160 and g > 160 and b < 50:
            # Strong noise image leaning slightly toward Family B (simulates 1 bad angle in multiview)
            vec = _unit_vec({1: 0.72, 0: 0.65, 5: 0.23})
        else:
            # OOD orthogonal vector far below similarity threshold
            vec = _unit_vec({3: 0.92, 15: 0.39})
        return [float(x) for x in vec.tolist()]


def test_multiview_voting_rescues_one_noisy_frame() -> None:
    fam_a_gallery = np.stack([_unit_vec({0: 1.0})], axis=0)
    fam_b_gallery = np.stack([_unit_vec({1: 1.0})], axis=0)
    fam_c_gallery = np.stack([_unit_vec({2: 1.0})], axis=0)
    gallery = {
        "family_a": fam_a_gallery,
        "family_b": fam_b_gallery,
        "family_c": fam_c_gallery,
    }

    # Two strong frames for family_a + 1 noisy frame leaning slightly toward family_b.
    frame_1 = _unit_vec({0: 0.95, 4: 0.31})
    frame_2 = _unit_vec({0: 0.93, 5: 0.36})
    frame_noisy = _unit_vec({1: 0.76, 0: 0.65})

    ranked = aggregate_multiview_votes([frame_1, frame_2, frame_noisy], gallery)
    assert ranked[0][0] == "family_a"
    assert ranked[0][1] > ranked[1][1]


def test_threshold_sweep_separates_valid_and_ood_scores() -> None:
    dummy_vec = _unit_vec({0: 1.0})
    records = [
        EmbeddedQueryRecord(
            image_path="q1.jpg",
            true_family="bolt",
            is_ood=False,
            embedding=dummy_vec,
            blur_score=200.0,
            latency_ms=10.0,
            top3_candidates=[("bolt", 0.88), ("nut", 0.45), ("washer", 0.30)],
            pred_top1="bolt",
            top1_score=0.88,
            is_top1_correct=True,
            is_top3_correct=True,
        ),
        EmbeddedQueryRecord(
            image_path="q2.jpg",
            true_family="nut",
            is_ood=False,
            embedding=dummy_vec,
            blur_score=210.0,
            latency_ms=11.0,
            top3_candidates=[("nut", 0.86), ("bolt", 0.40), ("washer", 0.25)],
            pred_top1="nut",
            top1_score=0.86,
            is_top1_correct=True,
            is_top3_correct=True,
        ),
        EmbeddedQueryRecord(
            image_path="ood1.jpg",
            true_family="OOD",
            is_ood=True,
            embedding=dummy_vec,
            blur_score=180.0,
            latency_ms=9.0,
            top3_candidates=[("bolt", 0.42), ("nut", 0.38), ("washer", 0.31)],
            pred_top1="bolt",
            top1_score=0.42,
            is_top1_correct=False,
            is_top3_correct=False,
        ),
        EmbeddedQueryRecord(
            image_path="ood2.jpg",
            true_family="OOD",
            is_ood=True,
            embedding=dummy_vec,
            blur_score=190.0,
            latency_ms=9.5,
            top3_candidates=[("nut", 0.50), ("bolt", 0.41), ("washer", 0.29)],
            pred_top1="nut",
            top1_score=0.50,
            is_top1_correct=False,
            is_top3_correct=False,
        ),
    ]

    sweep_rows, recommended = compute_threshold_sweep(records)
    assert len(sweep_rows) == 24
    # Optimal separating band lies strictly between max OOD score (0.50) and min valid score (0.86).
    assert 0.50 < recommended <= 0.86
    rec_row = next(r for r in sweep_rows if r.threshold == recommended)
    assert rec_row.f1_score == 1.0
    assert rec_row.ood_rejection_rate == 100.0
    assert rec_row.true_accept_rate == 100.0


def test_evaluate_benchmark_end_to_end_outputs_utf8_bom_reports(tmp_path: Path) -> None:
    dataset = tmp_path / "dataset"
    out_dir = tmp_path / "out"

    # Gallery: 3 families
    _write_color_image(dataset / "gallery" / "bulong_hex" / "g1.png", (0, 0, 230))
    _write_color_image(dataset / "gallery" / "vong_bi" / "g1.png", (0, 230, 0))
    _write_color_image(dataset / "gallery" / "long_den" / "g1.png", (230, 0, 0))

    # Query: 3 angles for bulong_hex (2 clean + 1 noisy -> multiview saves Top-1!), plus 1 for vong_bi
    _write_color_image(dataset / "query" / "bulong_hex" / "q1.png", (0, 0, 230))
    _write_color_image(dataset / "query" / "bulong_hex" / "q2.png", (0, 0, 230))
    _write_color_image(dataset / "query" / "bulong_hex" / "q3_noisy.png", (0, 190, 190))
    _write_color_image(dataset / "query" / "vong_bi" / "q1.png", (0, 230, 0))

    # OOD sample (gray -> orthogonal dim 3)
    _write_color_image(dataset / "ood" / "chia_khoa.png", (120, 120, 120))

    summary = evaluate_benchmark(
        dataset_dir=dataset,
        output_dir=out_dir,
        embedder=ColorChannelStubEmbedder(),
        segmenter=StubSegmenter(),
        use_clahe=False,
        multiview_size=3,
        threshold=0.72,
        model_path_label="stub-dinov2",
    )

    counts = summary["counts"]
    single = summary["single_frame"]
    multiview = summary["multiview_voting"]
    assert isinstance(counts, dict)
    assert isinstance(single, dict)
    assert isinstance(multiview, dict)
    assert counts["families"] == 3
    assert counts["in_domain_queries"] == 4
    assert counts["ood_queries"] == 1
    assert single["top1_accuracy"] == 75.0
    assert single["top3_accuracy"] == 100.0
    assert multiview["top1_accuracy"] == 100.0

    # Verify all 4 files exist and CSV files include UTF-8 BOM for Excel.
    expected_files = [
        "summary.json",
        "confusion_matrix.csv",
        "threshold_sweep.csv",
        "predictions.csv",
    ]
    for fname in expected_files:
        fpath = out_dir / fname
        assert fpath.is_file()
        if fname.endswith(".csv"):
            assert fpath.read_bytes().startswith(b"\xef\xbb\xbf")

    parsed_summary = json.loads((out_dir / "summary.json").read_text(encoding="utf-8"))
    assert parsed_summary["multiview_voting"]["top1_accuracy"] == 100.0

    with (out_dir / "confusion_matrix.csv").open("r", encoding="utf-8-sig") as f:
        cm_rows = list(csv.reader(f))
    assert REJECTED_LABEL in cm_rows[0]
    assert any(row[0] == "OOD" for row in cm_rows[1:])


def test_auto_split_and_missing_model_friendly_exit(tmp_path: Path, capsys) -> None:
    dataset = tmp_path / "auto_ds"
    for i in range(4):
        _write_color_image(dataset / "oc_vit" / f"img_{i}.png", (0, 0, 230))
        _write_color_image(dataset / "vong_bi" / f"img_{i}.png", (0, 230, 0))

    summary = evaluate_benchmark(
        dataset_dir=dataset,
        output_dir=tmp_path / "auto_out",
        embedder=ColorChannelStubEmbedder(),
        segmenter=StubSegmenter(),
        auto_split=True,
        gallery_per_family=2,
        use_clahe=False,
        multiview_size=2,
    )
    assert summary["single_frame"] == {"top1_accuracy": 100.0, "top3_accuracy": 100.0}

    exit_code = benchmark_main(
        [
            "--dataset-dir",
            str(dataset),
            "--model-path",
            str(tmp_path / "missing_dinov2.onnx"),
        ]
    )
    captured = capsys.readouterr()
    assert exit_code == 1
    assert "export_models.py --model dinov2" in captured.err
