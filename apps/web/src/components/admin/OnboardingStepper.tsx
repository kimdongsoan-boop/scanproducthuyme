"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Package,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Star,
  Trash2,
  WifiOff,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  ANGLE_TAG_LABELS,
  MEASURE_TYPE_LABELS,
  type AdminCategoryDto,
  type AdminFamilyDetailResponse,
  type AdminFamilyDto,
} from "@/components/admin/types";
import { CameraViewport } from "@/components/scan/CameraViewport";
import {
  DEFAULT_SIMILARITY_THRESHOLD,
  DINOV2_EMBEDDING_DIM,
  ONBOARDING_MAX_FRAMES,
  ONBOARDING_MIN_FRAMES,
} from "@/lib/constants";
import type { CompressedImageResult } from "@/lib/media/compress-image";
import { cn } from "@/lib/utils";
import type {
  AiErrorCode,
  AiErrorResponse,
  OnboardingEmbedApiResponse,
  ScanFamilyCandidate,
  SingleScanApiResponse,
} from "@/types/ai";
import type { AngleTag, MeasureType } from "@/types/database";

type StepNumber = 1 | 2 | 3 | 4;

const ANGLE_ORDER: readonly AngleTag[] = [
  "top",
  "angled_45",
  "side",
  "closeup",
  "other",
];

interface CapturedSampleItem {
  id: string;
  angleTag: AngleTag;
  previewUrl: string;
  cropPreviewBase64: string | null;
  sampleImageUrl: string | null;
  embedding: number[] | null;
  embeddingId?: string;
  blurScore: number;
  glareRatio: number;
  isAcceptable: boolean;
  qualityWarnings: string[];
  latencyMs: number;
}

interface OnboardingVariantDraft {
  id: string;
  sku_code: string;
  variant_label: string;
  length_mm: string;
  width_mm: string;
  diameter_mm: string;
  unit: string;
  price: string;
}

interface ParsedBannerError {
  code: AiErrorCode | "VALIDATION" | "NETWORK";
  message: string;
  isOffline: boolean;
}

function makeDraftRowId(): string {
  return `var-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function createEmptyVariantDraft(): OnboardingVariantDraft {
  return {
    id: makeDraftRowId(),
    sku_code: "",
    variant_label: "",
    length_mm: "",
    width_mm: "",
    diameter_mm: "",
    unit: "cái",
    price: "",
  };
}

function normalizeBase64Src(raw: string): string {
  if (raw.startsWith("data:")) return raw;
  return `data:image/jpeg;base64,${raw}`;
}

function parseOptionalMm(
  raw: string,
  label: string
): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { ok: false, error: `${label} phải là số ≥ 0.` };
  }
  return { ok: true, value: Math.round(parsed * 100) / 100 };
}

async function parseApiErrorBanner(
  res: Response,
  fallbackMessage: string
): Promise<ParsedBannerError> {
  try {
    const body = (await res.json()) as Partial<AiErrorResponse>;
    const code = body.error_code ?? body.error?.code;
    if (code === "AI_OFFLINE" || res.status === 503 || res.status === 504) {
      return {
        code: "AI_OFFLINE",
        message:
          body.message ||
          "Máy chủ AI đang ngoại tuyến — Kiểm tra dịch vụ AI Engine trên PC hoặc thử lại sau (dữ liệu đã nhập vẫn được giữ nguyên).",
        isOffline: true,
      };
    }
    return {
      code: code ?? "VALIDATION",
      message: body.message || body.error?.message || fallbackMessage,
      isOffline: false,
    };
  } catch (err) {
    void err;
    return {
      code: res.status >= 500 ? "AI_OFFLINE" : "VALIDATION",
      message: fallbackMessage,
      isOffline: res.status === 503 || res.status === 504,
    };
  }
}

function nextSuggestedAngle(
  current: AngleTag,
  usedAngles: readonly AngleTag[]
): AngleTag {
  const unused = ANGLE_ORDER.find(
    (tag) => tag !== current && !usedAngles.includes(tag)
  );
  if (unused) return unused;
  const currentIdx = ANGLE_ORDER.indexOf(current);
  return ANGLE_ORDER[(currentIdx + 1) % ANGLE_ORDER.length];
}

export function OnboardingStepper() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryFamilyId = searchParams?.get("family_id")?.trim() || null;

  // Step state: open at Step 2 immediately when appending angles to an existing family.
  const [step, setStep] = useState<StepNumber>(queryFamilyId ? 2 : 1);

  // Existing family context (?family_id=<uuid>)
  const [existingFamily, setExistingFamily] = useState<AdminFamilyDto | null>(
    null
  );
  const [existingEmbeddingCount, setExistingEmbeddingCount] = useState(0);
  const [isLoadingExisting, setIsLoadingExisting] = useState(
    Boolean(queryFamilyId)
  );

  // Categories for Step 1
  const [categories, setCategories] = useState<AdminCategoryDto[]>([]);
  const [isLoadingCategories, setIsLoadingCategories] = useState(true);

  // Step 1 state
  const [categoryId, setCategoryId] = useState("");
  const [familyName, setFamilyName] = useState("");
  const [measureType, setMeasureType] = useState<MeasureType>("length_width");
  const [description, setDescription] = useState("");

  // Step 2 state
  const [selectedAngle, setSelectedAngle] = useState<AngleTag>("top");
  const [capturedSamples, setCapturedSamples] = useState<CapturedSampleItem[]>(
    []
  );
  const [thumbnailSampleId, setThumbnailSampleId] = useState<string | null>(
    null
  );
  const [isExtractingEmbed, setIsExtractingEmbed] = useState(false);

  // Step 3 state
  const [variantDrafts, setVariantDrafts] = useState<OnboardingVariantDraft[]>(
    () => [createEmptyVariantDraft()]
  );
  const [isSavingFamily, setIsSavingFamily] = useState(false);

  // Step 4 state
  const [createdFamilyId, setCreatedFamilyId] = useState<string | null>(null);
  const [savedSummary, setSavedSummary] = useState<{
    variantsCount: number;
    embeddingsCount: number;
  } | null>(null);
  const [isTestingScan, setIsTestingScan] = useState(false);
  const [testScanResult, setTestScanResult] =
    useState<SingleScanApiResponse | null>(null);

  // Shared error / status banner
  const [bannerError, setBannerError] = useState<ParsedBannerError | null>(
    null
  );
  const [stepError, setStepError] = useState<string | null>(null);

  // Track object URLs created for client thumbnails so every URL gets revoked cleanly.
  const previewUrlsRef = useRef<Set<string>>(new Set());

  const revokeUrl = useCallback((url: string) => {
    if (url.startsWith("blob:")) {
      URL.revokeObjectURL(url);
      previewUrlsRef.current.delete(url);
    }
  }, []);

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  // Load Categories for Step 1
  useEffect(() => {
    const controller = new AbortController();

    const fetchCategories = async () => {
      setIsLoadingCategories(true);
      try {
        const res = await fetch("/api/admin/categories", {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as { categories?: AdminCategoryDto[] };
        const list = data.categories ?? [];
        setCategories(list);
        if (list.length > 0) {
          setCategoryId((prev) => prev || list[0].id);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        console.error("Failed to fetch admin categories:", err);
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingCategories(false);
        }
      }
    };

    void fetchCategories();
    return () => controller.abort();
  }, []);

  // Load Existing Family Details when ?family_id= is provided
  useEffect(() => {
    if (!queryFamilyId) {
      return;
    }

    const controller = new AbortController();

    const loadFamily = async () => {
      setIsLoadingExisting(true);
      setBannerError(null);
      try {
        const res = await fetch(
          `/api/admin/families/${encodeURIComponent(queryFamilyId)}`,
          {
            method: "GET",
            cache: "no-store",
            signal: controller.signal,
          }
        );

        if (!res.ok) {
          setBannerError(
            await parseApiErrorBanner(
              res,
              "Không tìm thấy nhóm sản phẩm cần bổ sung ảnh mẫu."
            )
          );
          return;
        }

        const data = (await res.json()) as AdminFamilyDetailResponse;
        setExistingFamily(data.family);
        setExistingEmbeddingCount(data.embeddings?.length ?? 0);
        setFamilyName(data.family.name);
        setCategoryId(data.family.category_id);
        setMeasureType(data.family.measure_type);
        setDescription(data.family.description ?? "");
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setBannerError({
          code: "NETWORK",
          message: "Lỗi kết nối khi tải thông tin nhóm sản phẩm.",
          isOffline: false,
        });
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingExisting(false);
        }
      }
    };

    void loadFamily();
    return () => controller.abort();
  }, [queryFamilyId]);

  const targetFamilyId = existingFamily?.id ?? createdFamilyId ?? queryFamilyId;
  const isAppendMode = Boolean(queryFamilyId);

  const validSamples = capturedSamples.filter(
    (s) => s.embedding && s.embedding.length === DINOV2_EMBEDDING_DIM
  );

  const effectiveThumbnailUrl =
    capturedSamples.find((s) => s.id === thumbnailSampleId)?.sampleImageUrl ??
    validSamples.find((s) => Boolean(s.sampleImageUrl))?.sampleImageUrl ??
    null;

  // Upload/extract a single image (from camera or gallery) through /api/admin/onboarding/embed
  const extractSingleSample = useCallback(
    async (
      file: File,
      angleToUse: AngleTag,
      replaceSampleId?: string
    ): Promise<boolean> => {
      setBannerError(null);
      setStepError(null);

      const formData = new FormData();
      formData.append("image", file, file.name);
      formData.append("angle_tag", angleToUse);
      if (queryFamilyId) {
        formData.append("family_id", queryFamilyId);
      }

      try {
        const res = await fetch("/api/admin/onboarding/embed", {
          method: "POST",
          body: formData,
        });

        if (!res.ok) {
          setBannerError(
            await parseApiErrorBanner(
              res,
              "Không thể trích xuất vector ảnh mẫu."
            )
          );
          return false;
        }

        const data = (await res.json()) as OnboardingEmbedApiResponse;
        const previewUrl = URL.createObjectURL(file);
        previewUrlsRef.current.add(previewUrl);

        const nextId =
          replaceSampleId ??
          `sample-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

        const newItem: CapturedSampleItem = {
          id: nextId,
          angleTag: data.angle_tag,
          previewUrl,
          cropPreviewBase64: data.crop_preview_base64,
          sampleImageUrl: data.sample_image_url,
          embedding: data.embedding,
          embeddingId: data.embedding_id,
          blurScore: data.blur_score,
          glareRatio: data.glare_ratio,
          isAcceptable: data.is_acceptable,
          qualityWarnings: data.quality_warnings,
          latencyMs: data.latency_ms,
        };

        setCapturedSamples((prev) => {
          if (replaceSampleId) {
            const old = prev.find((s) => s.id === replaceSampleId);
            if (old) revokeUrl(old.previewUrl);
            return prev.map((s) => (s.id === replaceSampleId ? newItem : s));
          }
          return [...prev, newItem];
        });

        if (
          data.embedding &&
          data.embedding.length === DINOV2_EMBEDDING_DIM &&
          data.sample_image_url
        ) {
          setThumbnailSampleId((prev) => prev ?? nextId);
        }

        if (queryFamilyId && data.embedding_id) {
          setExistingEmbeddingCount((c) => c + 1);
        }

        return true;
      } catch (err) {
        console.error("Onboarding embed request failed:", err);
        setBannerError({
          code: "AI_OFFLINE",
          message:
            "Máy chủ AI đang ngoại tuyến — Kiểm tra AI Engine rồi thử chụp lại (dữ liệu đã nhập vẫn được giữ nguyên).",
          isOffline: true,
        });
        return false;
      }
    },
    [queryFamilyId, revokeUrl]
  );

  const handleCaptureSample = useCallback(
    async (result: CompressedImageResult) => {
      if (isExtractingEmbed) return;
      if (capturedSamples.length >= ONBOARDING_MAX_FRAMES) {
        setStepError(
          `Đã đạt tối đa ${ONBOARDING_MAX_FRAMES} góc chụp tiêu chuẩn.`
        );
        return;
      }

      setIsExtractingEmbed(true);
      try {
        const ok = await extractSingleSample(result.file, selectedAngle);
        if (ok) {
          const used = [...capturedSamples.map((s) => s.angleTag), selectedAngle];
          setSelectedAngle((curr) => nextSuggestedAngle(curr, used));
        }
      } finally {
        setIsExtractingEmbed(false);
      }
    },
    [capturedSamples, extractSingleSample, isExtractingEmbed, selectedAngle]
  );

  const handlePickSampleFiles = useCallback(
    async (files: File[]) => {
      if (isExtractingEmbed || files.length === 0) return;

      const remaining = ONBOARDING_MAX_FRAMES - capturedSamples.length;
      if (remaining <= 0) {
        setStepError(
          `Đã đạt tối đa ${ONBOARDING_MAX_FRAMES} góc chụp tiêu chuẩn.`
        );
        return;
      }

      const slice = files.slice(0, remaining);
      if (files.length > remaining) {
        setStepError(
          `Chỉ lấy ${remaining} ảnh để không vượt quá ${ONBOARDING_MAX_FRAMES} góc mẫu.`
        );
      }

      setIsExtractingEmbed(true);
      let activeAngle = selectedAngle;
      const usedAngles = capturedSamples.map((s) => s.angleTag);

      try {
        for (const file of slice) {
          const ok = await extractSingleSample(file, activeAngle);
          if (!ok) break;
          usedAngles.push(activeAngle);
          activeAngle = nextSuggestedAngle(activeAngle, usedAngles);
        }
        setSelectedAngle(activeAngle);
      } finally {
        setIsExtractingEmbed(false);
      }
    },
    [capturedSamples, extractSingleSample, isExtractingEmbed, selectedAngle]
  );

  const handleRemoveSample = useCallback(
    async (sample: CapturedSampleItem) => {
      if (sample.embeddingId) {
        try {
          const res = await fetch(
            `/api/admin/embeddings/${encodeURIComponent(sample.embeddingId)}`,
            { method: "DELETE" }
          );
          if (!res.ok) {
            setBannerError(
              await parseApiErrorBanner(res, "Không thể xóa vector vừa lưu.")
            );
            return;
          }
          setExistingEmbeddingCount((c) => Math.max(0, c - 1));
        } catch (err) {
          console.error("Failed to remove persisted embedding:", err);
          setBannerError({
            code: "NETWORK",
            message: "Lỗi mạng khi xóa góc chụp khỏi cơ sở dữ liệu.",
            isOffline: false,
          });
          return;
        }
      }

      revokeUrl(sample.previewUrl);
      setCapturedSamples((prev) => prev.filter((item) => item.id !== sample.id));
      setThumbnailSampleId((prev) => (prev === sample.id ? null : prev));
    },
    [revokeUrl]
  );

  const handleRetakeSample = useCallback(
    async (sample: CapturedSampleItem) => {
      setSelectedAngle(sample.angleTag);
      await handleRemoveSample(sample);
    },
    [handleRemoveSample]
  );

  const handleStep1Continue = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setStepError(null);
    if (!categoryId) {
      setStepError("Vui lòng chọn danh mục cho nhóm sản phẩm.");
      return;
    }
    if (familyName.trim().length < 2) {
      setStepError("Tên nhóm sản phẩm cần tối thiểu 2 ký tự.");
      return;
    }
    setStep(2);
  };

  const handleStep2Continue = () => {
    setStepError(null);
    if (validSamples.length === 0) {
      setStepError("Cần tối thiểu 1 góc ảnh có vector 384-dim hợp lệ để tiếp tục.");
      return;
    }
    setStep(isAppendMode ? 4 : 3);
  };

  const handleDuplicateVariantRow = (rowId: string) => {
    setVariantDrafts((prev) => {
      const idx = prev.findIndex((row) => row.id === rowId);
      if (idx === -1) return prev;
      const source = prev[idx];
      const clone: OnboardingVariantDraft = {
        ...source,
        id: makeDraftRowId(),
        sku_code: source.sku_code ? `${source.sku_code}-COPY` : "",
      };
      return [...prev.slice(0, idx + 1), clone, ...prev.slice(idx + 1)];
    });
  };

  const handleSaveNewFamily = async () => {
    if (isSavingFamily) return;
    setStepError(null);
    setBannerError(null);

    if (validSamples.length === 0) {
      setStepError(
        "Chưa có vector mẫu AI hợp lệ — quay lại Bước 2 để chụp ít nhất 1 góc."
      );
      return;
    }

    if (variantDrafts.length === 0) {
      setStepError("Vui lòng nhập ít nhất 1 biến thể kích thước & giá.");
      return;
    }

    const parsedVariants: Array<{
      sku_code: string;
      variant_label: string;
      length_mm: number | null;
      width_mm: number | null;
      diameter_mm: number | null;
      unit: string;
      price: number;
      is_active: boolean;
    }> = [];

    for (let i = 0; i < variantDrafts.length; i += 1) {
      const row = variantDrafts[i];
      const sku = row.sku_code.trim();
      const label = row.variant_label.trim();
      const unit = row.unit.trim() || "cái";
      const priceNum = Number(row.price.trim());

      if (!sku) {
        setStepError(`Dòng ${i + 1}: Mã SKU không được để trống.`);
        return;
      }
      if (!label) {
        setStepError(`Dòng ${i + 1}: Nhãn kích thước không được để trống.`);
        return;
      }
      if (!row.price.trim() || !Number.isInteger(priceNum) || priceNum < 0) {
        setStepError(`Dòng ${i + 1}: Giá bán phải là số nguyên VNĐ ≥ 0.`);
        return;
      }

      const len = parseOptionalMm(row.length_mm, `Dòng ${i + 1} (Dài mm)`);
      if (!len.ok) {
        setStepError(len.error);
        return;
      }
      const width = parseOptionalMm(row.width_mm, `Dòng ${i + 1} (Rộng mm)`);
      if (!width.ok) {
        setStepError(width.error);
        return;
      }
      const diam = parseOptionalMm(
        row.diameter_mm,
        `Dòng ${i + 1} (Đường kính mm)`
      );
      if (!diam.ok) {
        setStepError(diam.error);
        return;
      }

      parsedVariants.push({
        sku_code: sku,
        variant_label: label,
        length_mm: len.value,
        width_mm: width.value,
        diameter_mm: diam.value,
        unit,
        price: priceNum,
        is_active: true,
      });
    }

    setIsSavingFamily(true);
    try {
      const embeddingsPayload = validSamples.map((s) => ({
        embedding: s.embedding as number[],
        angle_tag: s.angleTag,
        sample_image_url: s.sampleImageUrl,
      }));

      const res = await fetch("/api/admin/families", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category_id: categoryId,
          name: familyName.trim(),
          description: description.trim() || null,
          thumbnail_url: effectiveThumbnailUrl,
          measure_type: measureType,
          is_active: true,
          variants: parsedVariants,
          embeddings: embeddingsPayload,
        }),
      });

      if (!res.ok) {
        setBannerError(
          await parseApiErrorBanner(
            res,
            res.status === 409
              ? "Mã SKU bị trùng trong hệ thống. Vui lòng đổi mã SKU khác (ảnh mẫu Bước 2 vẫn được giữ nguyên)."
              : "Không thể lưu nhóm sản phẩm. Dữ liệu đã nhập vẫn được giữ nguyên."
          )
        );
        return;
      }

      const data = (await res.json()) as {
        family: AdminFamilyDto;
        variants_created: number;
        embeddings_created: number;
      };

      setCreatedFamilyId(data.family.id);
      setSavedSummary({
        variantsCount: data.variants_created,
        embeddingsCount: data.embeddings_created,
      });
      setStep(4);
    } catch (err) {
      console.error("Failed to create family in onboarding:", err);
      setBannerError({
        code: "NETWORK",
        message: "Lỗi kết nối khi lưu nhóm sản phẩm.",
        isOffline: false,
      });
    } finally {
      setIsSavingFamily(false);
    }
  };

  const runLiveTestScan = useCallback(
    async (file: File) => {
      if (isTestingScan) return;
      setIsTestingScan(true);
      setBannerError(null);
      setTestScanResult(null);

      try {
        const formData = new FormData();
        formData.append("images", file, file.name);

        const res = await fetch("/api/scan/single", {
          method: "POST",
          body: formData,
        });

        if (!res.ok) {
          setBannerError(
            await parseApiErrorBanner(
              res,
              "Không thể quét thử ảnh kiểm tra."
            )
          );
          return;
        }

        const data = (await res.json()) as SingleScanApiResponse;
        setTestScanResult(data);
      } catch (err) {
        console.error("Onboarding live verification scan failed:", err);
        setBannerError({
          code: "AI_OFFLINE",
          message:
            "Máy chủ AI đang ngoại tuyến — Chưa thể chạy quét kiểm tra tức thì.",
          isOffline: true,
        });
      } finally {
        setIsTestingScan(false);
      }
    },
    [isTestingScan]
  );

  const handleResetAll = () => {
    capturedSamples.forEach((s) => revokeUrl(s.previewUrl));
    setCapturedSamples([]);
    setThumbnailSampleId(null);
    setSelectedAngle("top");
    setExistingFamily(null);
    setExistingEmbeddingCount(0);
    setFamilyName("");
    setDescription("");
    setMeasureType("length_width");
    setVariantDrafts([createEmptyVariantDraft()]);
    setCreatedFamilyId(null);
    setSavedSummary(null);
    setTestScanResult(null);
    setBannerError(null);
    setStepError(null);
    setStep(1);
    if (queryFamilyId) {
      router.replace("/admin/onboarding");
    }
  };

  const testScanCandidates: ScanFamilyCandidate[] = testScanResult
    ? testScanResult.candidates.length > 0
      ? testScanResult.candidates
      : testScanResult.results
    : [];

  const matchedIndex =
    targetFamilyId && testScanCandidates.length > 0
      ? testScanCandidates.findIndex((c) => c.family_id === targetFamilyId)
      : -1;

  const thresholdUsed =
    testScanResult?.threshold_used ?? DEFAULT_SIMILARITY_THRESHOLD;
  const top1Candidate = testScanCandidates[0] ?? null;
  const isTop1Verified =
    matchedIndex === 0 &&
    top1Candidate !== null &&
    !testScanResult?.below_threshold &&
    top1Candidate.similarity_score >= thresholdUsed;

  const stepItems: ReadonlyArray<{ num: StepNumber; label: string }> = [
    { num: 1, label: "Thông tin nhóm" },
    { num: 2, label: "Chụp 3–5 góc mẫu" },
    { num: 3, label: "Biến thể & giá" },
    { num: 4, label: "Quét kiểm tra" },
  ];

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Top Title & Context Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-950 sm:text-2xl">
            Studio Nạp Mẫu AI (Zero-Retraining)
          </h1>
          <p className="text-xs text-slate-600 sm:text-sm">
            Chụp 3–5 góc tiêu chuẩn để trích xuất vector DINOv2 (384 chiều) và
            nhận diện ngay không cần train lại model.
          </p>
        </div>

        <Link
          href={
            targetFamilyId
              ? `/admin/products/${targetFamilyId}`
              : "/admin/products"
          }
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 transition-transform hover:bg-slate-100 active:scale-95"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>
            {targetFamilyId ? "Về chi tiết nhóm" : "Danh sách sản phẩm"}
          </span>
        </Link>
      </div>

      {/* Existing Family Append Banner */}
      {isAppendMode ? (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 sm:text-sm">
          {isLoadingExisting ? (
            <span className="inline-flex items-center gap-2 font-semibold">
              <Loader2 className="h-4 w-4 animate-spin text-amber-700" />
              Đang tải thông tin nhóm cần bổ sung...
            </span>
          ) : existingFamily ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                Đang bổ sung góc chụp AI cho nhóm:{" "}
                <strong className="font-extrabold">{existingFamily.name}</strong>{" "}
                (đã có{" "}
                <strong className="tabular-nums">
                  {existingEmbeddingCount}
                </strong>{" "}
                mẫu vector)
              </span>
              {step === 2 ? (
                <button
                  type="button"
                  onClick={() => setStep(4)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-950 px-3.5 py-1.5 text-xs font-bold text-amber-400 transition-transform hover:bg-slate-900 active:scale-95"
                >
                  <span>Chuyển sang Quét thử</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Horizontal 4-Step Progress Bar */}
      <nav
        aria-label="Tiến trình 4 bước nạp mẫu"
        className="grid grid-cols-2 gap-2 md:grid-cols-4"
      >
        {stepItems.map((item) => {
          const isCurrent = step === item.num;
          const isCompleted = step > item.num;
          const isDisabledInAppend =
            isAppendMode && (item.num === 1 || item.num === 3);

          return (
            <div
              key={item.num}
              className={cn(
                "flex min-h-[44px] items-center gap-2 rounded-2xl border px-3 py-2 text-xs font-bold transition-colors",
                isCurrent
                  ? "border-amber-500 bg-slate-950 text-amber-400 shadow-xs"
                  : isCompleted
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : isDisabledInAppend
                      ? "border-slate-200 bg-slate-100 text-slate-400"
                      : "border-slate-200 bg-white text-slate-600"
              )}
            >
              <span
                className={cn(
                  "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold tabular-nums",
                  isCurrent
                    ? "bg-amber-500 text-slate-950"
                    : isCompleted
                      ? "bg-emerald-600 text-white"
                      : "bg-slate-200 text-slate-700"
                )}
              >
                {isCompleted ? <Check className="h-3.5 w-3.5" /> : item.num}
              </span>
              <span className="truncate">{item.label}</span>
            </div>
          );
        })}
      </nav>

      {/* AI Offline / API Error Banner */}
      {bannerError ? (
        <div
          role="alert"
          className={cn(
            "flex items-start gap-3 rounded-2xl border p-4 text-xs font-semibold shadow-xs sm:text-sm",
            bannerError.isOffline
              ? "border-orange-300 bg-orange-50 text-orange-950"
              : "border-rose-300 bg-rose-50 text-rose-950"
          )}
        >
          {bannerError.isOffline ? (
            <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-orange-600" />
          ) : (
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <p>{bannerError.message}</p>
          </div>
          <button
            type="button"
            onClick={() => setBannerError(null)}
            className="min-h-[44px] rounded-xl px-3 py-1 text-xs font-bold opacity-80 transition-transform hover:opacity-100 active:scale-95"
          >
            Đóng
          </button>
        </div>
      ) : null}

      {/* Inline Step Validation Error */}
      {stepError ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-900"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <span>{stepError}</span>
        </div>
      ) : null}

      {/* ── STEP 1: FAMILY METADATA ── */}
      {step === 1 ? (
        <form
          onSubmit={handleStep1Continue}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-6"
        >
          <div>
            <h2 className="text-base font-bold text-slate-950">
              Bước 1: Nhập thông tin nhóm linh kiện mới
            </h2>
            <p className="text-xs text-slate-600">
              Định nghĩa nhóm sản phẩm chung trước khi chụp ảnh mẫu và nhập bảng
              kích thước.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="onb-category"
                className="block text-xs font-bold text-slate-700"
              >
                Danh mục *
              </label>
              <select
                id="onb-category"
                required
                disabled={isLoadingCategories}
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-base text-slate-900 focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
              >
                {categories.length === 0 ? (
                  <option value="">Đang tải danh mục...</option>
                ) : (
                  categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="onb-measure-type"
                className="block text-xs font-bold text-slate-700"
              >
                Kiểu đo chính khi quét bàn ArUco *
              </label>
              <select
                id="onb-measure-type"
                value={measureType}
                onChange={(e) => setMeasureType(e.target.value as MeasureType)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-base text-slate-900 focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
              >
                {(Object.keys(MEASURE_TYPE_LABELS) as MeasureType[]).map(
                  (key) => (
                    <option key={key} value={key}>
                      {MEASURE_TYPE_LABELS[key]}
                    </option>
                  )
                )}
              </select>
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <label
                htmlFor="onb-family-name"
                className="block text-xs font-bold text-slate-700"
              >
                Tên nhóm sản phẩm *
              </label>
              <input
                id="onb-family-name"
                type="text"
                required
                maxLength={200}
                value={familyName}
                onChange={(e) => setFamilyName(e.target.value)}
                placeholder="VD: Bu-lông lục giác chìm Inox 304"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-base font-semibold text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
              />
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <label
                htmlFor="onb-description"
                className="block text-xs font-bold text-slate-700"
              >
                Mô tả ngắn (tùy chọn)
              </label>
              <input
                id="onb-description"
                type="text"
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="VD: Thép không gỉ SUS304, bước ren tiêu chuẩn..."
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-base text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:bg-white focus:outline-none md:text-sm"
              />
            </div>
          </div>

          <div className="sticky bottom-0 z-20 -mx-4 border-t border-slate-200 bg-white/95 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-sm md:static md:mx-0 md:flex md:justify-end md:border-t-0 md:bg-transparent md:p-0 md:pt-2">
            <button
              type="submit"
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-xs transition-transform hover:bg-amber-400 active:scale-95 md:w-auto"
            >
              <span>Tiếp tục: Chụp 3–5 góc AI</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </form>
      ) : null}

      {/* ── STEP 2: CAPTURE 3-5 STANDARD ANGLES ── */}
      {step === 2 ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left / Top: Angle selector + Shared CameraViewport */}
            <div className="space-y-3 lg:col-span-6">
              <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600 tabular-nums">
                  Chọn nhãn góc sắp chụp ({capturedSamples.length}/
                  {ONBOARDING_MAX_FRAMES})
                </p>
                <div className="flex flex-nowrap gap-2 overflow-x-auto pb-0.5 no-scrollbar md:flex-wrap md:overflow-visible">
                  {ANGLE_ORDER.map((tag) => {
                    const isSelected = selectedAngle === tag;
                    const alreadyHasTag = capturedSamples.some(
                      (s) => s.angleTag === tag
                    );
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setSelectedAngle(tag)}
                        disabled={isExtractingEmbed}
                        className={cn(
                          "inline-flex min-h-[44px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-bold transition-transform active:scale-95",
                          isSelected
                            ? "border-amber-500 bg-slate-950 text-amber-400"
                            : alreadyHasTag
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                              : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                        )}
                      >
                        {alreadyHasTag ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : null}
                        <span>{ANGLE_TAG_LABELS[tag]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="relative">
                <CameraViewport
                  mode="onboarding"
                  guideLabel={`Đặt linh kiện giữa khung — Góc: ${ANGLE_TAG_LABELS[selectedAngle]}`}
                  onCaptureFile={(res) => void handleCaptureSample(res)}
                  onPickFiles={(files) => void handlePickSampleFiles(files)}
                  allowMultiplePick
                  isBusy={isExtractingEmbed}
                  disabledCapture={
                    capturedSamples.length >= ONBOARDING_MAX_FRAMES
                  }
                  captureLabel={
                    isExtractingEmbed
                      ? "Đang trích xuất..."
                      : `Chụp góc ${ANGLE_TAG_LABELS[selectedAngle]}`
                  }
                  badgeText={`${capturedSamples.length}/${ONBOARDING_MIN_FRAMES}–${ONBOARDING_MAX_FRAMES}`}
                />

                {isExtractingEmbed ? (
                  <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 rounded-2xl bg-[#0B0C0E]/80 p-4 text-center text-white backdrop-blur-xs">
                    <Loader2 className="h-8 w-8 animate-spin text-amber-400" />
                    <p className="text-sm font-bold">
                      Đang trích xuất vector DINOv2-small (384 chiều)...
                    </p>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Right / Bottom: Captured Sample List (Flat rows inside single bordered container) */}
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-6">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-950 tabular-nums">
                    Các góc đã trích xuất ({validSamples.length}/
                    {ONBOARDING_MIN_FRAMES} khuyến nghị)
                  </h2>
                  <p className="text-xs text-slate-600">
                    Tối đa {ONBOARDING_MAX_FRAMES} góc; nên đủ{" "}
                    {ONBOARDING_MIN_FRAMES} góc để Voting đa góc đạt chuẩn.
                  </p>
                </div>
              </div>

              {/* Progress indicator */}
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className={cn(
                    "h-full rounded-full transition-all duration-300",
                    validSamples.length >= ONBOARDING_MIN_FRAMES
                      ? "bg-emerald-500"
                      : "bg-amber-500"
                  )}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        (validSamples.length / ONBOARDING_MIN_FRAMES) * 100
                      )
                    )}%`,
                  }}
                />
              </div>

              {capturedSamples.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
                  <Camera className="h-8 w-8 text-slate-300" />
                  <p className="mt-2 text-xs font-bold text-slate-700">
                    Chưa có ảnh mẫu nào
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Chụp trực tiếp hoặc bấm &ldquo;Thư viện&rdquo; để chọn 1–5
                    ảnh linh kiện trên nền sạch.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-200 border-t border-slate-200">
                  {capturedSamples.map((sample) => {
                    const isThumb =
                      !isAppendMode &&
                      effectiveThumbnailUrl !== null &&
                      sample.sampleImageUrl === effectiveThumbnailUrl &&
                      (thumbnailSampleId === sample.id ||
                        thumbnailSampleId === null);
                    const hasVector =
                      sample.embedding !== null &&
                      sample.embedding.length === DINOV2_EMBEDDING_DIM;
                    const displaySrc = sample.cropPreviewBase64
                      ? normalizeBase64Src(sample.cropPreviewBase64)
                      : sample.previewUrl;

                    return (
                      <article
                        key={sample.id}
                        className={cn(
                          "py-3",
                          (sample.qualityWarnings.length > 0 || !hasVector) &&
                            "border-l-4 border-l-amber-500 pl-3"
                        )}
                      >
                        <div className="flex items-start gap-3">
                          <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                            <Image
                              src={displaySrc}
                              alt={`Mẫu ${ANGLE_TAG_LABELS[sample.angleTag]}`}
                              fill
                              unoptimized
                              className="object-cover"
                            />
                          </div>

                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-md bg-slate-900 px-2 py-0.5 text-[11px] font-bold text-amber-400">
                                {ANGLE_TAG_LABELS[sample.angleTag]}
                              </span>

                              {hasVector ? (
                                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Vector 384-dim sẵn sàng
                                </span>
                              ) : (
                                <span className="rounded-md bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-800">
                                  Không tạo được vector
                                </span>
                              )}
                            </div>

                            <p className="text-[11px] text-slate-600 tabular-nums">
                              Độ nét: {Math.round(sample.blurScore)} • Độ lóa:{" "}
                              {Math.round(sample.glareRatio * 100)}% •{" "}
                              {sample.latencyMs} ms
                            </p>

                            {sample.qualityWarnings.length > 0 ? (
                              <div className="rounded-lg border border-amber-300 bg-amber-100/80 px-2.5 py-1.5 text-[11px] font-semibold text-amber-950">
                                {sample.qualityWarnings.join(" ")}
                              </div>
                            ) : null}

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              {!isAppendMode && sample.sampleImageUrl ? (
                                <button
                                  type="button"
                                  onClick={() => setThumbnailSampleId(sample.id)}
                                  className={cn(
                                    "inline-flex min-h-[44px] items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-bold transition-transform active:scale-95",
                                    isThumb
                                      ? "border-amber-500 bg-amber-500 text-slate-950"
                                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                                  )}
                                >
                                  <Star className="h-3.5 w-3.5" />
                                  <span>
                                    {isThumb ? "Ảnh đại diện" : "Đặt đại diện"}
                                  </span>
                                </button>
                              ) : null}

                              <button
                                type="button"
                                onClick={() => void handleRetakeSample(sample)}
                                className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 transition-transform hover:bg-slate-100 active:scale-95"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                <span>Chụp lại</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => void handleRemoveSample(sample)}
                                aria-label={`Xóa góc ${ANGLE_TAG_LABELS[sample.angleTag]}`}
                                className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 transition-transform hover:bg-rose-100 active:scale-95"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Xóa</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Sticky Bottom Navigation Bar */}
          <div className="sticky bottom-0 z-20 -mx-3 border-t border-slate-200 bg-white/95 px-3 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-sm md:static md:mx-0 md:rounded-2xl md:border md:bg-white md:p-3.5 md:shadow-xs">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              {!isAppendMode ? (
                <button
                  type="button"
                  onClick={() => {
                    setStepError(null);
                    setStep(1);
                  }}
                  className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 transition-transform hover:bg-slate-100 active:scale-95"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Quay lại</span>
                </button>
              ) : (
                <div className="text-xs text-slate-600">
                  Mẫu chụp mới sẽ lưu thẳng vào nhóm{" "}
                  <strong>{existingFamily?.name ?? familyName}</strong>.
                </div>
              )}

              <button
                type="button"
                onClick={handleStep2Continue}
                disabled={validSamples.length === 0 || isExtractingEmbed}
                className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-xs transition-transform hover:bg-amber-400 active:scale-95 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 sm:flex-initial"
              >
                <span>
                  {isAppendMode
                    ? "Tiếp tục: Quét kiểm tra"
                    : "Tiếp tục: Biến thể & giá"}
                </span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ── STEP 3: VARIANTS & PRICING + ATOMIC SAVE ── */}
      {step === 3 && !isAppendMode ? (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-950">
                Bước 3: Nhập biến thể kích thước &amp; giá bán
              </h2>
              <p className="text-xs text-slate-600">
                Nhóm: <strong>{familyName}</strong> • Kiểu đo chính:{" "}
                <strong>{MEASURE_TYPE_LABELS[measureType]}</strong> •{" "}
                <strong className="tabular-nums">{validSamples.length}</strong>{" "}
                góc AI.
              </p>
            </div>

            <button
              type="button"
              onClick={() =>
                setVariantDrafts((prev) => [...prev, createEmptyVariantDraft()])
              }
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-900 transition-transform hover:bg-slate-100 active:scale-95"
            >
              <Plus className="h-4 w-4" />
              <span>Thêm dòng</span>
            </button>
          </div>

          <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50/50">
            {variantDrafts.map((row, idx) => (
              <div key={row.id} className="p-3 sm:p-3.5">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-800 tabular-nums">
                    Biến thể #{idx + 1}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleDuplicateVariantRow(row.id)}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 transition-transform hover:bg-slate-100 active:scale-95 md:min-h-[36px]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>Nhân bản</span>
                    </button>
                    {variantDrafts.length > 1 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setVariantDrafts((prev) =>
                            prev.filter((r) => r.id !== row.id)
                          )
                        }
                        aria-label={`Xóa dòng ${idx + 1}`}
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-700 transition-transform hover:bg-rose-100 active:scale-95 md:min-h-[36px] md:min-w-[36px]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="grid grid-cols-6 gap-2 md:grid-cols-12">
                  <div className="col-span-3 md:col-span-2">
                    <label className="mb-0.5 block text-[10px] font-bold uppercase text-slate-500">
                      Mã SKU *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="BL-M8-30"
                      value={row.sku_code}
                      onChange={(e) =>
                        setVariantDrafts((prev) =>
                          prev.map((r) =>
                            r.id === row.id
                              ? { ...r, sku_code: e.target.value }
                              : r
                          )
                        )
                      }
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-base font-semibold text-slate-900 focus:border-amber-500 focus:outline-none md:min-h-[40px] md:text-xs"
                    />
                  </div>

                  <div className="col-span-3 md:col-span-3">
                    <label className="mb-0.5 block text-[10px] font-bold uppercase text-slate-500">
                      Nhãn kích thước *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="M8 x 30mm"
                      value={row.variant_label}
                      onChange={(e) =>
                        setVariantDrafts((prev) =>
                          prev.map((r) =>
                            r.id === row.id
                              ? { ...r, variant_label: e.target.value }
                              : r
                          )
                        )
                      }
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-base font-bold text-slate-900 focus:border-amber-500 focus:outline-none md:min-h-[40px] md:text-xs"
                    />
                  </div>

                  <div className="col-span-2 md:col-span-1">
                    <label
                      className={cn(
                        "mb-0.5 block text-[10px] font-bold uppercase",
                        measureType === "length_width"
                          ? "text-amber-700"
                          : "text-slate-500"
                      )}
                    >
                      Dài mm
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.1"
                      min={0}
                      placeholder="30"
                      value={row.length_mm}
                      onChange={(e) =>
                        setVariantDrafts((prev) =>
                          prev.map((r) =>
                            r.id === row.id
                              ? { ...r, length_mm: e.target.value }
                              : r
                          )
                        )
                      }
                      className={cn(
                        "min-h-[44px] w-full rounded-xl border bg-white px-2 py-1.5 text-base tabular-nums focus:border-amber-500 focus:outline-none md:min-h-[40px] md:text-xs",
                        measureType === "length_width"
                          ? "border-amber-400"
                          : "border-slate-300"
                      )}
                    />
                  </div>

                  <div className="col-span-2 md:col-span-1">
                    <label
                      className={cn(
                        "mb-0.5 block text-[10px] font-bold uppercase",
                        measureType === "length_width"
                          ? "text-amber-700"
                          : "text-slate-500"
                      )}
                    >
                      Rộng mm
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.1"
                      min={0}
                      placeholder="13"
                      value={row.width_mm}
                      onChange={(e) =>
                        setVariantDrafts((prev) =>
                          prev.map((r) =>
                            r.id === row.id
                              ? { ...r, width_mm: e.target.value }
                              : r
                          )
                        )
                      }
                      className={cn(
                        "min-h-[44px] w-full rounded-xl border bg-white px-2 py-1.5 text-base tabular-nums focus:border-amber-500 focus:outline-none md:min-h-[40px] md:text-xs",
                        measureType === "length_width"
                          ? "border-amber-400"
                          : "border-slate-300"
                      )}
                    />
                  </div>

                  <div className="col-span-2 md:col-span-1">
                    <label
                      className={cn(
                        "mb-0.5 block text-[10px] font-bold uppercase",
                        measureType === "diameter"
                          ? "text-amber-700"
                          : "text-slate-500"
                      )}
                    >
                      Ø mm
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.1"
                      min={0}
                      placeholder="8"
                      value={row.diameter_mm}
                      onChange={(e) =>
                        setVariantDrafts((prev) =>
                          prev.map((r) =>
                            r.id === row.id
                              ? { ...r, diameter_mm: e.target.value }
                              : r
                          )
                        )
                      }
                      className={cn(
                        "min-h-[44px] w-full rounded-xl border bg-white px-2 py-1.5 text-base tabular-nums focus:border-amber-500 focus:outline-none md:min-h-[40px] md:text-xs",
                        measureType === "diameter"
                          ? "border-amber-400"
                          : "border-slate-300"
                      )}
                    />
                  </div>

                  <div className="col-span-2 md:col-span-2">
                    <label className="mb-0.5 block text-[10px] font-bold uppercase text-slate-500">
                      ĐVT
                    </label>
                    <input
                      type="text"
                      value={row.unit}
                      onChange={(e) =>
                        setVariantDrafts((prev) =>
                          prev.map((r) =>
                            r.id === row.id ? { ...r, unit: e.target.value } : r
                          )
                        )
                      }
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-base text-slate-900 focus:border-amber-500 focus:outline-none md:min-h-[40px] md:text-xs"
                    />
                  </div>

                  <div className="col-span-4 md:col-span-2">
                    <label className="mb-0.5 block text-[10px] font-bold uppercase text-slate-500">
                      Giá bán (VNĐ) *
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      required
                      min={0}
                      step={500}
                      placeholder="3500"
                      value={row.price}
                      onChange={(e) =>
                        setVariantDrafts((prev) =>
                          prev.map((r) =>
                            r.id === row.id
                              ? { ...r, price: e.target.value }
                              : r
                          )
                        )
                      }
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-base font-extrabold text-emerald-700 tabular-nums focus:border-amber-500 focus:outline-none md:min-h-[40px] md:text-xs"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="sticky bottom-0 z-20 -mx-4 border-t border-slate-200 bg-white/95 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-sm md:static md:mx-0 md:bg-transparent md:px-0 md:pt-4 md:pb-0">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={() => {
                  setStepError(null);
                  setStep(2);
                }}
                disabled={isSavingFamily}
                className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 transition-transform hover:bg-slate-100 active:scale-95"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Quay lại</span>
              </button>

              <button
                type="button"
                onClick={() => void handleSaveNewFamily()}
                disabled={isSavingFamily}
                className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-xs transition-transform hover:bg-emerald-500 active:scale-95 disabled:opacity-60 sm:flex-initial"
              >
                {isSavingFamily ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Đang lưu nhóm &amp; vector AI...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>Lưu nhóm sản phẩm</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ── STEP 4: INSTANT ZERO-RETRAINING VERIFICATION ── */}
      {step === 4 ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950 shadow-xs">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
              <div className="space-y-1">
                <h2 className="text-sm font-extrabold sm:text-base">
                  {isAppendMode
                    ? `Đã nạp bổ sung ${validSamples.length} góc vector AI cho "${existingFamily?.name ?? familyName}"!`
                    : `Đã kích hoạt "${familyName}" vào chỉ mục pgvector HNSW!`}
                </h2>
                <p className="text-xs text-emerald-900 tabular-nums">
                  {savedSummary
                    ? `Đã lưu ${savedSummary.embeddingsCount} góc vector 384-dim và ${savedSummary.variantsCount} biến thể giá (Zero-Retraining).`
                    : "Bây giờ bạn có thể chụp ngay 1 ảnh bất kỳ để kiểm tra AI nhận diện Top 1 tức thì."}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Test Scan Viewport */}
            <div className="relative lg:col-span-6">
              <CameraViewport
                mode="onboarding"
                guideLabel="Chụp 1 góc mới để kiểm tra AI nhận diện ngay"
                onCaptureFile={(res) => void runLiveTestScan(res.file)}
                onPickFiles={(files) => {
                  if (files[0]) void runLiveTestScan(files[0]);
                }}
                allowMultiplePick={false}
                isBusy={isTestingScan}
                captureLabel="Chụp & quét thử"
                badgeText="Kiểm tra Top 1"
              />
              {isTestingScan ? (
                <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 rounded-2xl bg-[#0B0C0E]/80 p-4 text-center text-white backdrop-blur-xs">
                  <Loader2 className="h-8 w-8 animate-spin text-amber-400" />
                  <p className="text-sm font-bold">
                    Đang đối chiếu với pgvector HNSW...
                  </p>
                </div>
              ) : null}
            </div>

            {/* Live Verification Result Card */}
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-6">
              <h3 className="text-sm font-bold text-slate-950">
                Kết quả kiểm chứng tức thì
              </h3>

              {!testScanResult ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
                  <Sparkles className="h-8 w-8 text-amber-500" />
                  <p className="mt-2 text-xs font-bold text-slate-800">
                    Chờ quét thử nghiệm 1 góc
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Bấm nút chụp hoặc chọn 1 ảnh kiểm thử để xác minh sản phẩm
                    mới đã lên Top 1 trên {`>`} {Math.round(thresholdUsed * 100)}
                    %.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {isTop1Verified && top1Candidate ? (
                    <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-950">
                      <p className="text-sm font-extrabold text-emerald-800 tabular-nums">
                        NHẬN DIỆN THÀNH CÔNG — TOP 1 (
                        {(top1Candidate.similarity_score * 100).toFixed(1)}%)
                      </p>
                      <p className="mt-1 text-xs text-emerald-900 tabular-nums">
                        Khớp chính xác <strong>{top1Candidate.family_name}</strong>{" "}
                        chỉ trong {testScanResult.latency_ms} ms không cần train
                        lại model.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
                      <p className="text-sm font-bold">
                        {matchedIndex > 0
                          ? `Sản phẩm mới đang đứng ở Top ${matchedIndex + 1} (${(
                              testScanCandidates[matchedIndex].similarity_score *
                              100
                            ).toFixed(1)}%)`
                          : "Chưa nhận diện chắc chắn sản phẩm mới vào Top 1"}
                      </p>
                      <p className="text-xs leading-relaxed">
                        Độ tự tin chưa tối ưu — Bạn nên bấm quay lại Bước 2 bổ
                        sung thêm 1–2 góc nghiêng hoặc nền nhám.
                      </p>
                      <button
                        type="button"
                        onClick={() => setStep(2)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 transition-transform hover:bg-amber-400 active:scale-95"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Quay lại Bước 2 bổ sung góc</span>
                      </button>
                    </div>
                  )}

                  {testScanCandidates.length > 0 ? (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                        Top gợi ý hệ thống trả về ({testScanResult.latency_ms}{" "}
                        ms)
                      </p>
                      {testScanCandidates.slice(0, 3).map((candidate, idx) => (
                        <div
                          key={candidate.family_id}
                          className={cn(
                            "flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs",
                            candidate.family_id === targetFamilyId
                              ? "border-emerald-300 bg-emerald-50/70 font-bold text-emerald-950"
                              : "border-slate-200 bg-slate-50 text-slate-700"
                          )}
                        >
                          <span className="truncate">
                            Top {idx + 1}: {candidate.family_name}
                          </span>
                          <span className="shrink-0 font-extrabold tabular-nums">
                            {(candidate.similarity_score * 100).toFixed(1)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-600 tabular-nums">
                      Không có ứng viên nào đạt ngưỡng{" "}
                      {Math.round(thresholdUsed * 100)}%.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Final Actions Footer */}
          <div className="sticky bottom-0 z-20 -mx-3 border-t border-slate-200 bg-white/95 px-3 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-sm md:static md:mx-0 md:rounded-2xl md:border md:bg-white md:p-4 md:shadow-xs">
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={handleResetAll}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 transition-transform hover:bg-amber-400 active:scale-95 sm:text-sm"
              >
                <Plus className="h-4 w-4" />
                <span>Nạp nhóm sản phẩm khác</span>
              </button>

              <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                {targetFamilyId ? (
                  <Link
                    href={`/admin/products/${targetFamilyId}`}
                    className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-slate-950 px-3.5 py-2 text-xs font-bold text-amber-400 transition-transform hover:bg-slate-900 active:scale-95 sm:text-sm"
                  >
                    <Package className="h-4 w-4 shrink-0" />
                    <span className="truncate">Xem chi tiết</span>
                  </Link>
                ) : null}

                <Link
                  href="/admin/products"
                  className={cn(
                    "inline-flex min-h-[48px] items-center justify-center rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 transition-transform hover:bg-slate-100 active:scale-95 sm:text-sm",
                    !targetFamilyId && "col-span-2"
                  )}
                >
                  Về danh sách
                </Link>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
