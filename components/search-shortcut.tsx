"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type { Capabilities } from "@/hooks/use-capabilities";
import { hasOpenOverlay } from "@/hooks/use-app-keyboard";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return !!target.closest(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
  );
}

/**
 * The cached capabilities without subscribing to the `["capabilities"]`
 * query: a second subscription next to the sidebar's breaks the hydration of
 * every page when notes are configured.
 */
function useCapabilitiesSnapshot(): Capabilities | undefined {
  const client = useQueryClient();
  const [, force] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (event.query.queryKey[0] === "capabilities") force();
    });
    return unsubscribe;
  }, [client]);
  return client.getQueryData<Capabilities>(["capabilities"]);
}

/**
 * Cmd/Ctrl+Shift+F opens the notes search from any page. Mounted inside the
 * query provider so it can read the capabilities; the per-project keyboard
 * layer cannot host it because it only mounts in the project shell.
 *
 * The frame owns the one `["capabilities"]` subscription; this component
 * keeps reading the cache without subscribing, because a second
 * subscription next to the frame's breaks the hydration of every page when
 * notes are configured. With the frame on every page there is no page that
 * reads no capabilities, so no second request is needed.
 *
 * On /search itself it focuses the query box instead of navigating, which
 * would drop the filters in the URL. The current address is read from
 * `window.location` in the handler, so the component never subscribes to
 * the router during render.
 */
export function SearchShortcut() {
  const router = useRouter();
  const cached = useCapabilitiesSnapshot();
  const caps = cached;
  const enabled = caps?.notes === true;
  const enabledRef = React.useRef(enabled);

  React.useEffect(() => {
    enabledRef.current = enabled;
    if (!enabled) return;
    const handler = (event: KeyboardEvent) => {
      if (!enabledRef.current) return;
      if (event.defaultPrevented) return;
      if (event.repeat) return;
      if (event.altKey) return;
      if (!(event.metaKey || event.ctrlKey)) return;
      if (!event.shiftKey) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (key !== "f") return;
      if (hasOpenOverlay()) return;
      if (isTypingTarget(event.target)) return;
      event.preventDefault();
      if (window.location.pathname === "/search") {
        document.querySelector<HTMLInputElement>("input[data-notes-search]")?.focus();
        return;
      }
      router.push("/search");
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [enabled, router]);

  return null;
}
