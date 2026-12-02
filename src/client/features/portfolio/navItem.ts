import { StackIcon } from "@phosphor-icons/react";
import { linkOptions } from "@tanstack/react-router";

// Lives here, not in navigation/items.ts, so that file carries only a one-line
// reference and upstream updates to it merge cleanly.
export const allSitesNavItem = linkOptions({
  to: "/sites" as const,
  label: "All sites",
  icon: StackIcon,
});
