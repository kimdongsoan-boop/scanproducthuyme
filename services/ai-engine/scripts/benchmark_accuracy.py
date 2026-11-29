"""Quantitative accuracy, latency, confusion-matrix, and threshold-sweep benchmark CLI for ScanProduct.

Reuses the exact preprocessing, FastSAM/center-crop, CLAHE, and DINOv2 ONNX modules
from `services/ai-engine/app/vision/` plus the multi-frame voting formula from
`apps/web/src/lib/ai/voting.ts`. Writes all reports without adding heavy ML packages.
"""

from __future__ import annotations

import argparse
import csv
import json
import statistics
import sys
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Protocol

import numpy as np

SERVICE_ROOT = Path(__file__).resolve().parent.parent
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

from app.config import get_settings  # noqa: E402
from app.vision.embedder import DinoV2Embedder, ModelNotLoadedError  # noqa: E402
from app.vision.preprocess import (  # noqa: E402
    apply_clahe,
    compute_blur_score,
    decode_image_bytes,
)
from app.vision.segmenter import FastSamSegmenter  # noqa: E402

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
CONSENSUS_BONUS_PER_EXTRA_FRAME = 0.015
MAX_CONSENSUS_BONUS = 0.045
DEFAULT_THRESHOLD = 0.72
REJECTED_LABEL = "REJECTED_OOD"


class DatasetLayoutError(ValueError):
    """Raised when the provided benchmark dataset directory structure is invalid."""


class EmbedderProtocol(Protocol):
    def embed(self, image_bgr: np.ndarray) -> list[float]: ...


class SegmenterProtocol(Protocol):
    def crop_primary_object(
        self, image_bgr: np.ndarray, padding_ratio: float = 0.10
    ) -> tuple[np.ndarray, str]: ...


@dataclass(frozen=True)
class DatasetSplit:
    gallery_by_family: dict[str, list[Path]]
    query_by_family: dict[str, list[Path]]
    ood_queries: list[Path]


@dataclass(frozen=True)
class EmbeddedQueryRecord:
    image_path: str
    true_family: str
    is_ood: bool
    embedding: np.ndarray
    blur_score: float
    latency_ms: float
    top3_candidates: list[tuple[str, float]]
    pred_top1: str
    top1_score: float
    is_top1_correct: bool
    is_top3_correct: bool


@dataclass(frozen=True)
class ThresholdSweepRow:
    threshold: float
    true_accept_rate: float
    false_reject_rate: float
    wrong_family_accept_rate: float
    ood_rejection_rate: float | None
    false_accept_rate: float | None
    precision: float
    recall: float
    f1_score: float


def _is_image_file(path: Path) -> bool:
    return path.is_file() and path.suffix.lower() in IMAGE_EXTENSIONS


def _sorted_images(folder: Path) -> list[Path]:
    return sorted((p for p in folder.iterdir() if _is_image_file(p)), key=lambda p: p.name)


def load_dataset_split(
    dataset_dir: Path,
    auto_split: bool = False,
    gallery_per_family: int = 4,
) -> DatasetSplit:
    """Discover gallery/query/OOD image files under `--dataset-dir` deterministically."""
    if not dataset_dir.is_dir():
        raise DatasetLayoutError(f"Dataset directory does not exist: {dataset_dir}")

    ood_dir = dataset_dir / "ood"
    ood_queries = (
        sorted((p for p in ood_dir.rglob("*") if _is_image_file(p)), key=str)
        if ood_dir.is_dir()
        else []
    )

    gallery_root = dataset_dir / "gallery"
    query_root = dataset_dir / "query"

    gallery_by_family: dict[str, list[Path]] = {}
    query_by_family: dict[str, list[Path]] = {}

    if not auto_split and gallery_root.is_dir() and query_root.is_dir():
        for fam_dir in sorted(
            (p for p in gallery_root.iterdir() if p.is_dir()),
            key=lambda p: p.name,
        ):
            imgs = _sorted_images(fam_dir)
            if imgs:
                gallery_by_family[fam_dir.name] = imgs

        for fam_dir in sorted(
            (p for p in query_root.iterdir() if p.is_dir()),
            key=lambda p: p.name,
        ):
            imgs = _sorted_images(fam_dir)
            if imgs:
                query_by_family[fam_dir.name] = imgs
    elif auto_split:
        if gallery_per_family < 1:
            raise DatasetLayoutError("--gallery-per-family must be >= 1.")
        for fam_dir in sorted(
            (
                p
                for p in dataset_dir.iterdir()
                if p.is_dir() and p.name not in {"ood", "gallery", "query"}
            ),
            key=lambda p: p.name,
        ):
            imgs = _sorted_images(fam_dir)
            if len(imgs) < 2:
                continue
            split_idx = min(gallery_per_family, len(imgs) - 1)
            gallery_by_family[fam_dir.name] = imgs[:split_idx]
            query_by_family[fam_dir.name] = imgs[split_idx:]
    else:
        raise DatasetLayoutError(
            "Dataset folder must contain gallery/<family> & query/<family>, or pass --auto-split."
        )

    if not gallery_by_family:
        raise DatasetLayoutError("No gallery product family images found in dataset.")
    if not query_by_family and not ood_queries:
        raise DatasetLayoutError("No query or OOD test images found in dataset.")

    return DatasetSplit(
        gallery_by_family=gallery_by_family,
        query_by_family=query_by_family,
        ood_queries=ood_queries,
    )


def extract_image_features(
    image_path: Path,
    embedder: EmbedderProtocol,
    segmenter: SegmenterProtocol,
    use_clahe: bool = True,
) -> tuple[np.ndarray, float, float]:
    """Run full vision extraction (decode -> blur -> crop -> optional CLAHE -> embed)."""
    raw_bytes = image_path.read_bytes()
    t0 = time.perf_counter()
    image_bgr = decode_image_bytes(raw_bytes)
    blur_score = compute_blur_score(image_bgr)
    crop_bgr, _ = segmenter.crop_primary_object(image_bgr)
    processed = apply_clahe(crop_bgr) if use_clahe else crop_bgr
    vec = embedder.embed(processed)
    latency_ms = (time.perf_counter() - t0) * 1000.0

    arr = np.asarray(vec, dtype=np.float32).reshape(-1)
    norm = float(np.linalg.norm(arr))
    if norm > 1e-12:
        arr = (arr / norm).astype(np.float32)
    return arr, float(blur_score), float(latency_ms)


def rank_families_by_cosine(
    query_vec: np.ndarray,
    gallery_vectors: dict[str, np.ndarray],
) -> list[tuple[str, float]]:
    """Rank all gallery families using max cosine similarity across family samples."""
    scores: list[tuple[str, float]] = []
    for family_name, sample_matrix in gallery_vectors.items():
        if sample_matrix.size == 0:
            continue
        sims = np.clip(sample_matrix @ query_vec, -1.0, 1.0)
        best_sim = float(np.max(sims))
        scores.append((family_name, round(best_sim, 6)))

    scores.sort(key=lambda item: (-item[1], item[0]))
    return scores


def aggregate_multiview_votes(
    frame_vectors: list[np.ndarray],
    gallery_vectors: dict[str, np.ndarray],
    top_k_per_frame: int = 10,
) -> list[tuple[str, float]]:
    """Mirror `apps/web/src/lib/ai/voting.ts` multi-frame + mean-pool voting in Python."""
    if not frame_vectors:
        return []

    frame_scores_by_family: dict[str, list[float]] = {}
    for vec in frame_vectors:
        ranked = rank_families_by_cosine(vec, gallery_vectors)[:top_k_per_frame]
        for family_name, sim in ranked:
            frame_scores_by_family.setdefault(family_name, []).append(sim)

    mean_raw = np.mean(np.stack(frame_vectors, axis=0), axis=0)
    mean_norm = float(np.linalg.norm(mean_raw))
    mean_vec = (
        (mean_raw / mean_norm).astype(np.float32) if mean_norm > 1e-12 else mean_raw
    )
    mean_ranked = rank_families_by_cosine(mean_vec, gallery_vectors)[:top_k_per_frame]
    mean_scores_by_family = {family_name: sim for family_name, sim in mean_ranked}

    all_families = set(frame_scores_by_family.keys()) | set(mean_scores_by_family.keys())
    voted: list[tuple[str, float, int]] = []

    for family_name in all_families:
        f_scores = frame_scores_by_family.get(family_name, [])
        voting_frames = len(f_scores)
        best_frame = max(f_scores) if f_scores else 0.0
        avg_frame = sum(f_scores) / voting_frames if voting_frames > 0 else 0.0
        mean_score = mean_scores_by_family.get(family_name)

        if mean_score is not None and voting_frames > 0:
            base_score = 0.5 * mean_score + 0.3 * best_frame + 0.2 * avg_frame
        elif mean_score is not None:
            base_score = mean_score
        else:
            base_score = 0.6 * best_frame + 0.4 * avg_frame

        consensus_bonus = (
            min(
                MAX_CONSENSUS_BONUS,
                CONSENSUS_BONUS_PER_EXTRA_FRAME * (voting_frames - 1),
            )
            if voting_frames > 1
            else 0.0
        )
        final_score = min(1.0, max(0.0, round(base_score + consensus_bonus, 4)))
        voted.append((family_name, final_score, voting_frames))

    voted.sort(key=lambda entry: (-entry[1], -entry[2], entry[0]))
    return [(family_name, score) for family_name, score, _ in voted]


def compute_threshold_sweep(
    records: list[EmbeddedQueryRecord],
) -> tuple[list[ThresholdSweepRow], float]:
    """Sweep thresholds 0.50..0.95 (step 0.02) and propose the optimal threshold."""
    thresholds = [round(0.50 + i * 0.02, 2) for i in range(23)]
    thresholds.append(0.95)

    in_domain = [r for r in records if not r.is_ood]
    ood_records = [r for r in records if r.is_ood]
    n_in = len(in_domain)
    n_ood = len(ood_records)

    rows: list[ThresholdSweepRow] = []

    for thresh in thresholds:
        true_accept = sum(
            1 for r in in_domain if r.is_top1_correct and r.top1_score >= thresh
        )
        false_reject = sum(1 for r in in_domain if r.top1_score < thresh)
        wrong_accept = sum(
            1 for r in in_domain if not r.is_top1_correct and r.top1_score >= thresh
        )

        if n_ood > 0:
            ood_false_accept = sum(1 for r in ood_records if r.top1_score >= thresh)
            ood_true_reject = n_ood - ood_false_accept
            ood_rej_rate = round((ood_true_reject / n_ood) * 100.0, 2)
            fa_rate = round((ood_false_accept / n_ood) * 100.0, 2)
        else:
            ood_false_accept = 0
            ood_rej_rate = None
            fa_rate = None

        ta_rate = round((true_accept / n_in) * 100.0, 2) if n_in > 0 else 0.0
        fr_rate = round((false_reject / n_in) * 100.0, 2) if n_in > 0 else 0.0
        wa_rate = round((wrong_accept / n_in) * 100.0, 2) if n_in > 0 else 0.0

        total_accepted = true_accept + wrong_accept + ood_false_accept
        precision = true_accept / total_accepted if total_accepted > 0 else 0.0
        recall = true_accept / n_in if n_in > 0 else 0.0
        f1 = (
            (2.0 * precision * recall / (precision + recall))
            if (precision + recall) > 0.0
            else 0.0
        )

        rows.append(
            ThresholdSweepRow(
                threshold=thresh,
                true_accept_rate=ta_rate,
                false_reject_rate=fr_rate,
                wrong_family_accept_rate=wa_rate,
                ood_rejection_rate=ood_rej_rate,
                false_accept_rate=fa_rate,
                precision=round(precision, 4),
                recall=round(recall, 4),
                f1_score=round(f1, 4),
            )
        )

    best_f1 = max((row.f1_score for row in rows), default=0.0)
    if best_f1 <= 0.0:
        recommended = DEFAULT_THRESHOLD
    else:
        tied_best = [row for row in rows if row.f1_score == best_f1]
        # Pick the center of the optimal F1 plateau to maximize safety margin from both sides.
        recommended = tied_best[len(tied_best) // 2].threshold

    return rows, recommended


def evaluate_benchmark(
    dataset_dir: Path,
    output_dir: Path,
    embedder: EmbedderProtocol,
    segmenter: SegmenterProtocol,
    auto_split: bool = False,
    gallery_per_family: int = 4,
    use_clahe: bool = True,
    multiview_size: int = 3,
    threshold: float = DEFAULT_THRESHOLD,
    model_path_label: str = "",
) -> dict[str, object]:
    """Run full benchmark pipeline over a dataset and emit JSON/CSV artifacts."""
    split = load_dataset_split(
        dataset_dir=dataset_dir,
        auto_split=auto_split,
        gallery_per_family=gallery_per_family,
    )

    gallery_vectors: dict[str, np.ndarray] = {}
    gallery_count = 0
    for family_name, paths in split.gallery_by_family.items():
        vecs = []
        for path in paths:
            vec, _, _ = extract_image_features(
                path, embedder=embedder, segmenter=segmenter, use_clahe=use_clahe
            )
            vecs.append(vec)
            gallery_count += 1
        gallery_vectors[family_name] = np.stack(vecs, axis=0)

    records: list[EmbeddedQueryRecord] = []
    vectors_by_family: dict[str, list[np.ndarray]] = {}

    for family_name, paths in split.query_by_family.items():
        fam_vecs: list[np.ndarray] = []
        for path in paths:
            vec, blur, latency_ms = extract_image_features(
                path, embedder=embedder, segmenter=segmenter, use_clahe=use_clahe
            )
            ranked = rank_families_by_cosine(vec, gallery_vectors)
            top3 = ranked[:3]
            pred_top1, top1_score = top3[0] if top3 else ("", 0.0)
            top1_ok = pred_top1 == family_name
            top3_ok = any(name == family_name for name, _ in top3)

            records.append(
                EmbeddedQueryRecord(
                    image_path=str(path),
                    true_family=family_name,
                    is_ood=False,
                    embedding=vec,
                    blur_score=round(blur, 2),
                    latency_ms=round(latency_ms, 2),
                    top3_candidates=top3,
                    pred_top1=pred_top1,
                    top1_score=top1_score,
                    is_top1_correct=top1_ok,
                    is_top3_correct=top3_ok,
                )
            )
            fam_vecs.append(vec)
        vectors_by_family[family_name] = fam_vecs

    for path in split.ood_queries:
        vec, blur, latency_ms = extract_image_features(
            path, embedder=embedder, segmenter=segmenter, use_clahe=use_clahe
        )
        ranked = rank_families_by_cosine(vec, gallery_vectors)
        top3 = ranked[:3]
        pred_top1, top1_score = top3[0] if top3 else ("", 0.0)
        records.append(
            EmbeddedQueryRecord(
                image_path=str(path),
                true_family="OOD",
                is_ood=True,
                embedding=vec,
                blur_score=round(blur, 2),
                latency_ms=round(latency_ms, 2),
                top3_candidates=top3,
                pred_top1=pred_top1,
                top1_score=top1_score,
                is_top1_correct=False,
                is_top3_correct=False,
            )
        )

    in_domain = [r for r in records if not r.is_ood]
    n_in = len(in_domain)
    single_top1 = (
        round((sum(1 for r in in_domain if r.is_top1_correct) / n_in) * 100.0, 2)
        if n_in > 0
        else 0.0
    )
    single_top3 = (
        round((sum(1 for r in in_domain if r.is_top3_correct) / n_in) * 100.0, 2)
        if n_in > 0
        else 0.0
    )

    # Multi-frame voting evaluation over chunks of `multiview_size` per family.
    chunk_size = max(1, multiview_size)
    mv_groups = 0
    mv_top1_hits = 0
    mv_top3_hits = 0

    for family_name, vecs in vectors_by_family.items():
        for start_idx in range(0, len(vecs), chunk_size):
            chunk = vecs[start_idx : start_idx + chunk_size]
            if not chunk:
                continue
            voted_top3 = aggregate_multiview_votes(chunk, gallery_vectors)[:3]
            mv_groups += 1
            if voted_top3 and voted_top3[0][0] == family_name:
                mv_top1_hits += 1
            if any(name == family_name for name, _ in voted_top3):
                mv_top3_hits += 1

    mv_top1 = round((mv_top1_hits / mv_groups) * 100.0, 2) if mv_groups > 0 else 0.0
    mv_top3 = round((mv_top3_hits / mv_groups) * 100.0, 2) if mv_groups > 0 else 0.0

    latencies = sorted(r.latency_ms for r in records)
    mean_lat = round(statistics.mean(latencies), 2) if latencies else 0.0
    p50_lat = round(float(np.percentile(latencies, 50)), 2) if latencies else 0.0
    p95_lat = round(float(np.percentile(latencies, 95)), 2) if latencies else 0.0

    sweep_rows, recommended_threshold = compute_threshold_sweep(records)

    # Write 4 artifacts into `--output-dir`
    output_dir.mkdir(parents=True, exist_ok=True)

    summary_payload: dict[str, object] = {
        "config": {
            "dataset_dir": str(dataset_dir),
            "model_path": model_path_label,
            "use_clahe": use_clahe,
            "multiview_size": chunk_size,
            "evaluated_threshold": threshold,
        },
        "counts": {
            "families": len(gallery_vectors),
            "gallery_images": gallery_count,
            "in_domain_queries": n_in,
            "ood_queries": len(split.ood_queries),
            "multiview_groups": mv_groups,
        },
        "single_frame": {
            "top1_accuracy": single_top1,
            "top3_accuracy": single_top3,
        },
        "multiview_voting": {
            "top1_accuracy": mv_top1,
            "top3_accuracy": mv_top3,
        },
        "latency_ms": {
            "mean_latency_ms": mean_lat,
            "p50_latency_ms": p50_lat,
            "p95_latency_ms": p95_lat,
        },
        "recommended_threshold": recommended_threshold,
    }

    (output_dir / "summary.json").write_text(
        json.dumps(summary_payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    family_labels = sorted(gallery_vectors.keys())
    row_labels = family_labels + (["OOD"] if split.ood_queries else [])
    col_labels = family_labels + [REJECTED_LABEL]
    cm_counts: dict[str, dict[str, int]] = {
        r_lbl: {c_lbl: 0 for c_lbl in col_labels} for r_lbl in row_labels
    }
    for rec in records:
        pred_col = rec.pred_top1 if rec.top1_score >= threshold else REJECTED_LABEL
        if pred_col not in cm_counts[rec.true_family]:
            pred_col = REJECTED_LABEL
        cm_counts[rec.true_family][pred_col] += 1

    with (output_dir / "confusion_matrix.csv").open(
        "w", newline="", encoding="utf-8-sig"
    ) as f:
        writer = csv.writer(f)
        writer.writerow(["true_family \\ predicted_family", *col_labels])
        for r_lbl in row_labels:
            writer.writerow([r_lbl, *(cm_counts[r_lbl][c_lbl] for c_lbl in col_labels)])

    with (output_dir / "threshold_sweep.csv").open(
        "w", newline="", encoding="utf-8-sig"
    ) as f:
        fieldnames = list(asdict(sweep_rows[0]).keys())
        dict_writer = csv.DictWriter(f, fieldnames=fieldnames)
        dict_writer.writeheader()
        for row in sweep_rows:
            dict_writer.writerow(asdict(row))

    with (output_dir / "predictions.csv").open(
        "w", newline="", encoding="utf-8-sig"
    ) as f:
        writer = csv.writer(f)
        writer.writerow(
            [
                "image_path",
                "true_family",
                "is_ood",
                "pred_top1",
                "top1_score",
                "pred_top2",
                "top2_score",
                "pred_top3",
                "top3_score",
                "is_top1_correct",
                "is_top3_correct",
                "accepted_at_threshold",
                "blur_score",
                "latency_ms",
            ]
        )
        for rec in records:
            c1 = rec.top3_candidates[0] if len(rec.top3_candidates) > 0 else ("", "")
            c2 = rec.top3_candidates[1] if len(rec.top3_candidates) > 1 else ("", "")
            c3 = rec.top3_candidates[2] if len(rec.top3_candidates) > 2 else ("", "")
            writer.writerow(
                [
                    rec.image_path,
                    rec.true_family,
                    rec.is_ood,
                    c1[0],
                    c1[1],
                    c2[0],
                    c2[1],
                    c3[0],
                    c3[1],
                    rec.is_top1_correct,
                    rec.is_top3_correct,
                    rec.top1_score >= threshold,
                    rec.blur_score,
                    rec.latency_ms,
                ]
            )

    return summary_payload


def _resolve_relative_weight(raw_path: str) -> Path:
    candidate = Path(raw_path)
    if candidate.is_absolute():
        return candidate
    if candidate.is_file():
        return candidate
    return SERVICE_ROOT / candidate


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    settings = get_settings()
    parser = argparse.ArgumentParser(
        description="Evaluate ScanProduct Top-1/Top-3 accuracy, latency, and optimal cosine threshold."
    )
    parser.add_argument(
        "--dataset-dir",
        type=Path,
        required=True,
        help="Path to dataset root (gallery/+query/[+ood/] or <family>/ with --auto-split).",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("benchmark_results"),
        help="Destination folder for summary.json and CSV reports.",
    )
    parser.add_argument(
        "--model-path",
        type=Path,
        default=_resolve_relative_weight(settings.DINOV2_MODEL_PATH),
        help="Path to dinov2_vits14.onnx weight file.",
    )
    parser.add_argument(
        "--fastsam-path",
        type=Path,
        default=_resolve_relative_weight(settings.FASTSAM_MODEL_PATH),
        help="Optional path to fastsam_s.onnx weight file (falls back to center_crop).",
    )
    parser.add_argument(
        "--auto-split",
        action="store_true",
        help="Split <dataset-dir>/<family> automatically into gallery and query sets.",
    )
    parser.add_argument(
        "--gallery-per-family",
        type=int,
        default=4,
        help="Number of gallery images per family when --auto-split is enabled.",
    )
    parser.add_argument(
        "--disable-clahe",
        action="store_true",
        help="Disable CLAHE preprocessing for ablation benchmark comparisons.",
    )
    parser.add_argument(
        "--multiview-size",
        type=int,
        default=3,
        help="Number of consecutive query images per family grouped for Multi-frame Voting.",
    )
    parser.add_argument(
        "--threshold",
        type=float,
        default=DEFAULT_THRESHOLD,
        help="Reference similarity threshold for confusion matrix and acceptance report.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    try:
        embedder = DinoV2Embedder(model_path=args.model_path, embedding_dim=384)
    except (ModelNotLoadedError, FileNotFoundError, RuntimeError) as exc:
        print(
            f"[ERROR] Không thể nạp model ONNX tại '{args.model_path}': {exc}\n"
            "Hãy export model DINOv2 trước bằng lệnh:\n"
            "  cd services/ai-engine ; python scripts/export_models.py --model dinov2",
            file=sys.stderr,
        )
        return 1

    segmenter = FastSamSegmenter(model_path=args.fastsam_path)

    try:
        summary = evaluate_benchmark(
            dataset_dir=args.dataset_dir,
            output_dir=args.output_dir,
            embedder=embedder,
            segmenter=segmenter,
            auto_split=args.auto_split,
            gallery_per_family=args.gallery_per_family,
            use_clahe=not args.disable_clahe,
            multiview_size=args.multiview_size,
            threshold=args.threshold,
            model_path_label=str(args.model_path),
        )
    except DatasetLayoutError as exc:
        print(f"[ERROR] Lỗi cấu trúc thư mục ảnh test: {exc}", file=sys.stderr)
        return 1

    print(json.dumps(summary, ensure_ascii=False, indent=2))
    print(f"[OK] Benchmark reports written to: {args.output_dir.resolve()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
