"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { normalizeLegacySprintParams } from "@/lib/filters";

export type UrlHistoryMode = "push" | "replace";
export type UrlParamsUpdater = (params: URLSearchParams) => void;
export type UrlUpdater = (url: URL) => void;

// Next.js hears a native history write only through a wrapper its router
// installs in an effect after hydration. A click in the milliseconds between
// hydration and that effect changes the address but not useSearchParams, so
// the screen ignores it. Such a write is announced again once the router
// listens; Next restores an address written before hydration too.
let routerListening = false;
let unheardWrite = false;

function announceUnheardWrite() {
  routerListening = true;
  if (!unheardWrite) return;
  unheardWrite = false;
  window.history.replaceState(null, "", window.location.href);
}

/**
 * Read and update state in the current URL without navigating away. Native
 * history updates are reflected by Next's useSearchParams, including browser
 * back and forward navigation.
 */
export function useUrlState() {
  const searchParams = useSearchParams();

  React.useEffect(() => {
    if (routerListening) return;
    // Effects run child first, so the router's own effect has run by the next task.
    const timer = window.setTimeout(announceUnheardWrite, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const updateLocation = React.useCallback(
    (update: UrlUpdater, mode: UrlHistoryMode = "push") => {
      const url = new URL(window.location.href);
      update(url);

      const next = `${url.pathname}${url.search}${url.hash}`;
      const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (next === current) return;

      if (mode === "replace") window.history.replaceState(null, "", next);
      else window.history.pushState(null, "", next);
      if (!routerListening) unheardWrite = true;
    },
    [],
  );

  const updateUrl = React.useCallback(
    (update: UrlParamsUpdater, mode: UrlHistoryMode = "push") => {
      updateLocation((url) => {
        update(url.searchParams);
        normalizeLegacySprintParams(url.searchParams);
      }, mode);
    },
    [updateLocation],
  );

  return { searchParams, updateLocation, updateUrl };
}
