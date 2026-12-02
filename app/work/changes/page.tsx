import { Suspense } from "react";
import type { Metadata } from "next";
import { ChangesScreen } from "@/components/work/changes-screen";
import { projectTitle } from "@/lib/app-title";

export const metadata: Metadata = { title: projectTitle("CHGs") };

export default function WorkChangesPage() {
  return (
    <Suspense fallback={<p lang="pt-BR">Carregando as CHGs…</p>}>
      <ChangesScreen />
    </Suspense>
  );
}
