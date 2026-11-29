import { Suspense } from "react";
import { ProductDetailManager } from "@/components/admin/ProductDetailManager";

function ProductDetailFallback() {
  return (
    <div className="space-y-4">
      <div className="h-8 w-44 animate-pulse rounded-lg bg-slate-200" />
      <div className="h-56 w-full animate-pulse rounded-2xl bg-slate-200" />
      <div className="h-64 w-full animate-pulse rounded-2xl bg-slate-200" />
    </div>
  );
}

async function ProductDetailLoader({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ProductDetailManager familyId={id} />;
}

export default function AdminProductDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<ProductDetailFallback />}>
      <ProductDetailLoader params={params} />
    </Suspense>
  );
}
