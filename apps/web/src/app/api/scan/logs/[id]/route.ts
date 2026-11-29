import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AiProxyError, toErrorNextResponse } from "@/lib/ai/proxy";
import { POS_MAX_QUANTITY_PER_ITEM } from "@/lib/constants";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  handleDbError,
  parseJsonBody,
  parseUuidParam,
  uuidParamSchema,
} from "@/lib/validation/catalog";
import type { ScanConfirmedItems } from "@/types/database";

const confirmedItemInputSchema = z.object({
  family_id: uuidParamSchema,
  variant_id: uuidParamSchema,
  family_name: z.string().trim().min(1).max(200),
  variant_label: z.string().trim().min(1).max(120),
  quantity: z.number().int().min(1).max(POS_MAX_QUANTITY_PER_ITEM),
  unit_price: z.number().int().min(0),
});

const patchScanLogSchema = z.object({
  confirmed_items: z
    .array(confirmedItemInputSchema)
    .min(1, "Cần ít nhất 1 sản phẩm để xác nhận scan log."),
  is_corrected: z.boolean(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const scanLogId = parseUuidParam(id, "id");
    const body = await parseJsonBody(request, patchScanLogSchema);

    const confirmedPayload: ScanConfirmedItems = {
      items: body.confirmed_items.map((item) => ({
        variant_id: item.variant_id,
        variant_label: item.variant_label,
        family_id: item.family_id,
        quantity: item.quantity,
        unit_price: item.unit_price,
        subtotal: item.quantity * item.unit_price,
      })),
    };

    const supabaseAdmin = createAdminClient();
    const { data: updated, error } = await supabaseAdmin
      .from("scan_logs")
      .update({
        confirmed_items: confirmedPayload,
        is_corrected: body.is_corrected,
      })
      .eq("id", scanLogId)
      .select("id, is_corrected")
      .maybeSingle();

    if (error) {
      handleDbError(error);
    }
    if (!updated) {
      throw new AiProxyError(
        404,
        "VALIDATION_ERROR",
        "Không tìm thấy bản ghi scan_logs."
      );
    }

    return NextResponse.json(
      {
        updated: true,
        id: updated.id,
        is_corrected: updated.is_corrected,
      },
      { status: 200 }
    );
  } catch (error) {
    return toErrorNextResponse(error);
  }
}
