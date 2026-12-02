import type { Metadata } from "next";
import { ProjectsPage } from "@/components/settings/projects-page";
import { projectTitle } from "@/lib/app-title";

export const metadata: Metadata = { title: projectTitle("Ajustes") };

export default function SettingsPage() {
  return <ProjectsPage />;
}
