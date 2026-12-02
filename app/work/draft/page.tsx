import type { Metadata } from "next";
import { DraftScreen } from "@/components/work/draft-screen";
import { projectTitle } from "@/lib/app-title";

export const metadata: Metadata = { title: projectTitle("Preparar item") };

export default function WorkDraftPage() {
  return <DraftScreen />;
}
