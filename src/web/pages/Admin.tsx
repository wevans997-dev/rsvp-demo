import type { ReactNode } from "react";
import { canSeeDashboard, canSeePlanner } from "../../shared/api";
import { AvailabilityGridPage } from "../admin/AvailabilityPage";
import { DatesPage } from "../admin/DatesPage";
import { GuestDetailPage } from "../admin/GuestDetailPage";
import { GuestsPage } from "../admin/GuestsPage";
import { SettingsPage } from "../admin/SettingsPage";
import { PlannerPage } from "../planner/PlannerPage";
import { Redirect } from "../router";
import type { Session } from "../session";

export interface AdminRoute {
  title: string;
  render: (session: Session) => ReactNode;
}

function page(path: string, session: Session): ReactNode {
  const role = session.state.me?.role;
  if (path === "/admin/guests") return <GuestsPage />;
  if (path === "/admin/availability") return <AvailabilityGridPage />;
  if (path === "/admin/dates") return <DatesPage />;
  if (path === "/admin/settings" && role === "owner") return <SettingsPage />;
  // Checked here so a regular admin is redirected before any planner request is made.
  if (path === "/admin/invite-planner" && role && canSeePlanner(role)) return <PlannerPage />;
  const guestId = /^\/admin\/guests\/([^/]+)$/.exec(path)?.[1];
  // Keyed so that moving between two guests starts from a clean page.
  if (guestId) return <GuestDetailPage key={guestId} guestId={decodeURIComponent(guestId)} />;
  return <Redirect to="/admin/guests" />;
}

const TITLES: [RegExp, string][] = [
  [/^\/admin\/guests\/./, "Guest"],
  [/^\/admin\/availability$/, "Availability"],
  [/^\/admin\/dates$/, "Date options"],
  [/^\/admin\/settings$/, "Settings"],
  [/^\/admin\/invite-planner$/, "Invite planner"],
];

/**
 * Every dashboard path. Anyone below admin is sent to their guest
 * page before any dashboard component mounts, so no admin request is ever made for them.
 */
export function adminRoute(path: string): AdminRoute {
  return {
    title: `${TITLES.find(([pattern]) => pattern.test(path))?.[1] ?? "Guests"} · Admin`,
    render: (session) => {
      const role = session.state.me?.role;
      if (!role || !canSeeDashboard(role)) return <Redirect to="/guest" flash="no-access" />;
      return page(path, session);
    },
  };
}
