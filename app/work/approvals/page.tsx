import { Suspense } from "react";
import type { Metadata } from "next";
import { ApprovalsScreen } from "@/components/work/approvals-screen";
import { projectTitle } from "@/lib/app-title";

export const metadata: Metadata = { title: projectTitle("Aprovações") };

export default function WorkApprovalsPage() {
  return (
    <Suspense fallback={<p lang="pt-BR">Carregando as aprovações…</p>}>
      <ApprovalsScreen />
    </Suspense>
  );
}
