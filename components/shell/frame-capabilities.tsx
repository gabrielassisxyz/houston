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

/**
 * Read the frame's capabilities. Must be used under `AppFrame`; throws
 * outside it so a missing provider fails by name instead of silently
 * falling back to a second query.
 */
export function useFrameCapabilities(): FrameCapabilitiesValue {
  const ctx = React.useContext(FrameCapabilitiesContext);
  if (!ctx) throw new Error("useFrameCapabilities must be used within AppFrame");
  return ctx;
}
