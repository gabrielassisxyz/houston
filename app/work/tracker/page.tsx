import { Suspense } from "react";
import type { Metadata } from "next";
import { TrackerScreen } from "@/components/work/tracker-screen";
import { projectTitle } from "@/lib/app-title";

export const metadata: Metadata = { title: projectTitle("Work tracker") };

export default function WorkTrackerPage() {
  return (
    <Suspense fallback={<p lang="pt-BR">Carregando o work tracker…</p>}>
      <TrackerScreen />
    </Suspense>
  );
}
