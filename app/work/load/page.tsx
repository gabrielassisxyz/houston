import type { Metadata } from "next";
import { LoadScreen } from "@/components/work/load-screen";
import { projectTitle } from "@/lib/app-title";

export const metadata: Metadata = { title: projectTitle("Carga diária") };

export default function WorkLoadPage() {
  return <LoadScreen />;
}
