import { Suspense } from "react";
import { OnboardingStepper } from "@/components/admin/OnboardingStepper";

function OnboardingFallback() {
  return (
    <div className="space-y-4">
      <div className="h-10 w-64 animate-pulse rounded-xl bg-slate-200" />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div
            key={idx}
            className="h-12 animate-pulse rounded-2xl bg-slate-200"
          />
        ))}
      </div>
      <div className="h-72 w-full animate-pulse rounded-2xl bg-slate-200" />
    </div>
  );
}

export default function AdminOnboardingPage() {
  return (
    <Suspense fallback={<OnboardingFallback />}>
      <OnboardingStepper />
    </Suspense>
  );
}
