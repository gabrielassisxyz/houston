import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { projectTitle } from "@/lib/app-title";
import { getProject } from "@/lib/config";

type Props = {
  params: Promise<{ projectId: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { projectId } = await params;
  const project = getProject(projectId);

  return project ? { title: projectTitle(project.name) } : {};
}

export default async function ProjectPage({ params }: Props) {
  const { projectId } = await params;
  // A project route owns transient UI state (drawer trails, palettes, and the
  // notification watcher baseline). A distinct key prevents state from one
  // client-side project visit leaking into the next one.
  //
  // No <Suspense> around the shell. The route is dynamic, so useSearchParams
  // needs none; and React streams a boundary this large after its fallback,
  // parked in a hidden element until its reveal script runs. A context above it
  // that changes in that window (the frame's capabilities, a saved theme) makes
  // React drop the server HTML and render the shell again on the client, and
  // for that moment the page holds two boards.
  return <AppShell key={projectId} projectId={projectId} />;
}
