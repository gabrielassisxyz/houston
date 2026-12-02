import { Suspense } from "react";
import type { Metadata } from "next";
import { IncidentsScreen } from "@/components/work/incidents-screen";
import { projectTitle } from "@/lib/app-title";

export const metadata: Metadata = { title: projectTitle("Incidentes") };

export default function WorkIncidentsPage() {
  return (
    <Suspense fallback={<p lang="pt-BR">Carregando os incidentes…</p>}>
      <IncidentsScreen />
    </Suspense>
  );
}
