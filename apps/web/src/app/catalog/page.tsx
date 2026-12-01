import { Suspense } from "react";
import { CatalogView } from "@/components/catalog/CatalogView";

function CatalogLoadingFallback() {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-3 py-4 sm:px-5">
      <div className="h-12 w-full animate-pulse rounded-2xl bg-slate-200" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 lg:gap-4">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div
            key={idx}
            className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white"
          >
            <div className="aspect-square w-full animate-pulse bg-slate-200" />
            <div className="space-y-2 p-2.5 sm:p-3.5">
              <div className="h-3 w-16 animate-pulse rounded bg-slate-200" />
              <div className="h-4 w-full animate-pulse rounded bg-slate-200" />
            </div>
          </div>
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
