import { Suspense } from "react";
import type { Metadata } from "next";
import { IncidentDetailScreen } from "@/components/work/incident-detail-screen";
import { projectTitle } from "@/lib/app-title";

export const metadata: Metadata = { title: projectTitle("Incidente") };

type Props = { params: Promise<{ key: string }> };

/**
 * The page's `[key]` arrives as the encoded path segment (`a%2Fb`), unlike
 * the detail API route's, which the router hands back decoded. A segment that
 * is not valid percent-encoding, such as a typed `50%off`, is the key as it is.
 */
function decodeKeySegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** One incident, keyed in the path by `encodeURIComponent(key)`. */
export default async function WorkIncidentDetailPage({ params }: Props) {
  const { key } = await params;
  return (
    <Suspense fallback={<p lang="pt-BR">Carregando o incidente…</p>}>
      <IncidentDetailScreen incidentKey={decodeKeySegment(key)} />
    </Suspense>
  );
}
