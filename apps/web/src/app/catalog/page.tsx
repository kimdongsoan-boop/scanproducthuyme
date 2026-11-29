import { Suspense } from "react";
import { CatalogView } from "@/components/catalog/CatalogView";

function CatalogLoadingFallback() {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-3 py-4 sm:px-5">
      <div className="h-12 w-full animate-pulse rounded-2xl bg-slate-200" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div
            key={idx}
            className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white"
          />
        ))}
      </div>
    </div>
  );
}

export default function CatalogPage() {
  return (
    <Suspense fallback={<CatalogLoadingFallback />}>
      <CatalogView />
    </Suspense>
  );
}
