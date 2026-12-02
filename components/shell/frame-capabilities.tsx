"use client";
import * as React from "react";
import type { Capabilities } from "@/hooks/use-capabilities";

interface FrameCapabilitiesValue {
  caps: Capabilities;
  isPending: boolean;
  isError: boolean;
}

const FrameCapabilitiesContext = React.createContext<FrameCapabilitiesValue | null>(null);

/**
 * The capabilities as the frame provides them. The frame owns the one
 * `["capabilities"]` subscription; everything inside it reads here instead
 * of calling `useCapabilities` again, so a second subscription can never
 * break hydration when notes are configured.
 */
export function FrameCapabilitiesProvider({
  value,
  children,
}: {
  value: FrameCapabilitiesValue;
  children: React.ReactNode;
}) {
  return (
    <FrameCapabilitiesContext.Provider value={value}>
      {children}
    </FrameCapabilitiesContext.Provider>
  );
}

const INITIAL_CAPS: Capabilities = {
  work: false,
  collect: false,
  humanActor: "you",
  chain: false,
  notes: false,
  obsidianVault: null,
  workRenewCommand: null,
};

const INITIAL_VALUE: FrameCapabilitiesValue = {
  caps: INITIAL_CAPS,
  isPending: true,
  isError: false,
};

function subscribeNever() {
  return () => {};
}

/**
 * False during SSR and the initial client hydration pass, true immediately
 * afterwards. Components inside a `<Suspense>` boundary read this before
 * using QueryClient data that `AppFrame` (above the boundary) may have already
 * fetched before the boundary hydrated.
 */
export function useHydrated(): boolean {
  return React.useSyncExternalStore(subscribeNever, () => true, () => false);
}

/**
 * Read the frame's capabilities. Must be used under `AppFrame`; throws
 * outside it so a missing provider fails by name instead of silently
 * falling back to a second query.
 */
export function useFrameCapabilities(): FrameCapabilitiesValue {
  const ctx = React.useContext(FrameCapabilitiesContext);
  if (!ctx) throw new Error("useFrameCapabilities must be used within AppFrame");
  const hydrated = useHydrated();
  return hydrated ? ctx : INITIAL_VALUE;
}
