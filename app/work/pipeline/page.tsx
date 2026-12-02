import type { Metadata } from "next";
import { PipelineScreen } from "@/components/work/pipeline-screen";
import { projectTitle } from "@/lib/app-title";

export const metadata: Metadata = { title: projectTitle("Esteira") };

export default function WorkPipelinePage() {
  return <PipelineScreen />;
}
