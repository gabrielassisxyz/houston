import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * The summary only carries links that passed the builders of
 * `lib/outbound-links.ts`, and `null` for the rest. This check is the last
 * line behind them: whatever is not an `https:` address is never an `href`.
 */
function isOutboundHref(href: string | null | undefined): href is string {
  if (typeof href !== "string" || href === "") return false;
  try {
    return new URL(href).protocol === "https:";
  } catch {
    return false;
  }
}

/** A link out of Houston, or its text with no anchor when the link did not pass. */
export function WorkExternalLink({
  href,
  className,
  children,
}: {
  href: string | null | undefined;
  className?: string;
  children: React.ReactNode;
}) {
  if (!isOutboundHref(href)) return <span className={className}>{children}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--text)] hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]",
        className,
      )}
    >
      {children}
    </a>
  );
}
