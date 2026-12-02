import { Suspense } from "react";
import type { Metadata } from "next";
import { ObservabilityScreen } from "@/components/work/observability-screen";
import { projectTitle } from "@/lib/app-title";

export const metadata: Metadata = { title: projectTitle("Observabilidade") };

export default function WorkObservabilityPage() {
  return (
    <Suspense fallback={<p lang="pt-BR">Carregando a observabilidade…</p>}>
      <ObservabilityScreen />
    </Suspense>
  );
}
