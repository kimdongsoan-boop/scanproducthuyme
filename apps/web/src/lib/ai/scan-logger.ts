import { createAdminClient } from "@/lib/supabase/admin";
import type { Json, ScanMode } from "@/types/database";

export interface CreateScanLogInput {
  scan_mode: ScanMode;
  latency_ms: number;
  detected_count: number;
  raw_predictions: Json;
  confirmed_items?: Json | null;
  is_corrected?: boolean;
}

/**
 * Safely insert a row into `public.scan_logs` using the server-side admin client.
 * Never throws so database logging hiccups do not break user price quotes.
 */
export async function createScanLog(
  payload: CreateScanLogInput
): Promise<string | null> {
  try {
    const supabaseAdmin = createAdminClient();
    const { data, error } = await supabaseAdmin
      .from("scan_logs")
      .insert({
        scan_mode: payload.scan_mode,
        latency_ms: Math.max(0, Math.round(payload.latency_ms)),
        detected_count: payload.detected_count,
        raw_predictions: payload.raw_predictions,
        confirmed_items: payload.confirmed_items ?? null,
        is_corrected: payload.is_corrected ?? false,
      })
      .select("id")
      .single();

    if (error || !data) {
      console.error("[SCAN_LOG_INSERT_ERROR]", error?.message ?? "No ID returned");
      return null;
    }

    return data.id;
  } catch (err) {
    console.error(
      "[SCAN_LOG_INSERT_EXCEPTION]",
      err instanceof Error ? err.message : String(err)
    );
    return null;
  }
}
