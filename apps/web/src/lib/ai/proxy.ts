import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import {
  AI_OFFLINE_MESSAGE,
  AI_PROXY_TIMEOUT_MS,
  MAX_UPLOAD_BYTES,
} from "@/lib/constants";
import type { AiErrorCode, AiErrorResponse } from "@/types/ai";

export class AiProxyError extends Error {
  readonly status: number;
  readonly errorCode: AiErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    errorCode: AiErrorCode,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "AiProxyError";
    this.status = status;
    this.errorCode = errorCode;
    this.details = details;
  }
}

interface AiEngineConfig {
  baseUrl: string;
  apiKey: string;
}

function getAiEngineConfig(): AiEngineConfig {
  if (typeof window !== "undefined") {
    throw new AiProxyError(
      500,
      "INTERNAL_ERROR",
      "AI Proxy can only execute on the server."
    );
  }

  const rawUrl = process.env.AI_ENGINE_URL?.trim();
  const apiKey = process.env.AI_ENGINE_API_KEY?.trim();

  if (!rawUrl || !apiKey) {
    throw new AiProxyError(
      503,
      "AI_OFFLINE",
      "Máy chủ AI chưa được cấu hình đầy đủ trên server."
    );
  }

  return {
    baseUrl: rawUrl.replace(/\/+$/, ""),
    apiKey,
  };
}

export function assertPayloadSize(
  files: File[],
  maxBytes: number = MAX_UPLOAD_BYTES
): void {
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  if (totalBytes > maxBytes) {
    throw new AiProxyError(
      413,
      "PAYLOAD_TOO_LARGE",
      `Tổng dung lượng ảnh (${(totalBytes / (1024 * 1024)).toFixed(2)}MB) vượt quá giới hạn 4MB.`,
      { total_bytes: totalBytes, max_bytes: maxBytes }
    );
  }
}

function isKnownAiErrorCode(value: unknown): value is AiErrorCode {
  return (
    value === "BLURRY_IMAGE" ||
    value === "ARUCO_NOT_FOUND" ||
    value === "AI_OFFLINE" ||
    value === "PAYLOAD_TOO_LARGE" ||
    value === "VALIDATION_ERROR" ||
    value === "UNAUTHORIZED" ||
    value === "INTERNAL_ERROR"
  );
}

function extractAiErrorPayload(
  parsed: unknown,
  fallbackStatus: number
): { code: AiErrorCode; message: string; details?: Record<string, unknown> } {
  if (typeof parsed === "object" && parsed !== null) {
    const record = parsed as Record<string, unknown>;
    const errorObj =
      typeof record.error === "object" && record.error !== null
        ? (record.error as Record<string, unknown>)
        : null;

    const candidateCode = record.error_code ?? errorObj?.code;
    const candidateMsg = errorObj?.message ?? record.message;
    const candidateDetails =
      typeof errorObj?.details === "object" && errorObj.details !== null
        ? (errorObj.details as Record<string, unknown>)
        : undefined;

    if (isKnownAiErrorCode(candidateCode) && typeof candidateMsg === "string") {
      return {
        code: candidateCode,
        message: candidateMsg,
        details: candidateDetails,
      };
    }
  }

  const statusCodeMap: Record<number, AiErrorCode> = {
    400: "VALIDATION_ERROR",
    401: "UNAUTHORIZED",
    413: "PAYLOAD_TOO_LARGE",
    422: "VALIDATION_ERROR",
  };

  return {
    code: statusCodeMap[fallbackStatus] ?? "AI_OFFLINE",
    message:
      fallbackStatus >= 500
        ? AI_OFFLINE_MESSAGE
        : `AI Engine trả về lỗi HTTP ${fallbackStatus}.`,
  };
}

export async function callAiEngine<T>(
  path: string,
  init: {
    method?: "GET" | "POST";
    body?: FormData;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const { baseUrl, apiKey } = getAiEngineConfig();
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const timeoutMs = init.timeoutMs ?? AI_PROXY_TIMEOUT_MS;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${normalizedPath}`, {
      method: init.method ?? "POST",
      headers: {
        "X-AI-API-Key": apiKey,
      },
      body: init.body,
      signal: controller.signal,
      cache: "no-store",
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    throw new AiProxyError(
      503,
      "AI_OFFLINE",
      isAbort
        ? "Máy chủ AI phản hồi quá thời gian chờ (8s)."
        : AI_OFFLINE_MESSAGE
    );
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    let parsed: unknown = null;
    try {
      parsed = await response.json();
    } catch (parseErr) {
      // Upstream returned non-JSON error body (e.g. Cloudflare Tunnel 502 HTML)
      void parseErr;
    }

    if (response.status >= 500) {
      const normalized5xx = extractAiErrorPayload(parsed, response.status);
      throw new AiProxyError(
        503,
        "AI_OFFLINE",
        normalized5xx.code === "AI_OFFLINE"
          ? normalized5xx.message
          : AI_OFFLINE_MESSAGE,
        normalized5xx.details
      );
    }

    const normalized = extractAiErrorPayload(parsed, response.status);
    throw new AiProxyError(
      response.status,
      normalized.code,
      normalized.message,
      normalized.details
    );
  }

  return (await response.json()) as T;
}

export function toErrorNextResponse(
  error: unknown
): NextResponse<AiErrorResponse> {
  if (error instanceof AiProxyError) {
    return NextResponse.json<AiErrorResponse>(
      {
        success: false,
        error_code: error.errorCode,
        message: error.message,
        error: {
          code: error.errorCode,
          message: error.message,
          details: error.details,
        },
      },
      { status: error.status }
    );
  }

  unstable_rethrow(error);

  const message =
    error instanceof Error ? error.message : "Unexpected internal server error.";
  console.error("[AI_PROXY_UNEXPECTED]", message);

  return NextResponse.json<AiErrorResponse>(
    {
      success: false,
      error_code: "INTERNAL_ERROR",
      message: "Lỗi hệ thống nội bộ khi xử lý yêu cầu.",
      error: {
        code: "INTERNAL_ERROR",
        message: "Lỗi hệ thống nội bộ khi xử lý yêu cầu.",
      },
    },
    { status: 500 }
  );
}
