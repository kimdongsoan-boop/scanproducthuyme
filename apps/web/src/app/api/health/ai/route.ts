import { NextResponse, connection } from "next/server";
import { callAiEngine } from "@/lib/ai/proxy";
import type { AiHealthResponse } from "@/types/ai";

const HEALTH_TIMEOUT_MS = 3_000;

export async function GET() {
  await connection();

  try {
    const health = await callAiEngine<AiHealthResponse>("/health", {
      method: "GET",
      timeoutMs: HEALTH_TIMEOUT_MS,
    });

    return NextResponse.json(
      {
        online: true,
        models_loaded: health.models_loaded,
        models_detail: health.models_detail,
        embedding_dim: health.embedding_dim,
        version: health.version,
      },
      { status: 200 }
    );
  } catch (err) {
    // Return 200 with online: false so PWA status badge degrades cleanly without browser 503 console noise.
    void err;
    return NextResponse.json(
      {
        online: false,
        error_code: "AI_OFFLINE" as const,
      },
      { status: 200 }
    );
  }
}
