import type { Metadata } from "next";
import { OvernightScreen } from "@/components/work/overnight-screen";
import { projectTitle } from "@/lib/app-title";

export const metadata: Metadata = { title: projectTitle("Madrugada") };

export default function OvernightPage() {
  return <OvernightScreen />;
}
