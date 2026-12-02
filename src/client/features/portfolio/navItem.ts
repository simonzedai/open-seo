import {
  ShieldWarningIcon,
  StackIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import { linkOptions } from "@tanstack/react-router";

// Lives here, not in navigation/items.ts, so that file carries only a one-line
// reference and upstream updates to it merge cleanly.
export const allSitesNavItem = linkOptions({
  to: "/sites" as const,
  label: "All sites",
  icon: StackIcon,
});

export function gapNavItem(projectId: string) {
  return linkOptions({
    to: "/p/$projectId/gap" as const,
    params: { projectId },
    search: {},
    label: "Competitor Gap",
    icon: UsersThreeIcon,
  });
}

export function toxicLinksNavItem(projectId: string) {
  return linkOptions({
    to: "/p/$projectId/toxic-links" as const,
    params: { projectId },
    search: {},
    label: "Toxic Links",
    icon: ShieldWarningIcon,
  });
}
