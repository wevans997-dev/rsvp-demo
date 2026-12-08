import type { ReactNode } from "react";
import { canSeePlanner } from "../../shared/api";
import { EVENT } from "../../shared/event";
import { Button } from "../components/Button";
import { Icon, type IconName } from "../components/Icon";
import { Notice } from "../components/Notice";
import { Loading, Monogram } from "../components/Shell";
import { Link } from "../router";
import { useMe } from "../session";
import { type Loaded, ROLE_LABEL } from "./data";

export type AdminSection = "guests" | "availability" | "dates" | "planner" | "settings";

interface NavItem {
  section: AdminSection;
  label: string;
  icon: IconName;
  to: string;
  ownerOnly?: boolean;
  /** Present only for the owner and super admins; a regular admin never sees it. */
  plannerOnly?: boolean;
}

const NAV: NavItem[] = [
  { section: "guests", label: "Guests", icon: "users", to: "/admin/guests" },
  { section: "availability", label: "Availability", icon: "grid", to: "/admin/availability" },
  { section: "dates", label: "Date options", icon: "calendar", to: "/admin/dates" },
  {
    section: "planner",
    label: "Invite planner",
    icon: "board",
    to: "/admin/invite-planner",
    plannerOnly: true,
  },
  {
    section: "settings",
    label: "Settings",
    icon: "shield",
    to: "/admin/settings",
    ownerOnly: true,
  },
];

function NavLinks({ active, icons }: { active: AdminSection; icons: boolean }) {
  const me = useMe();
  return NAV.filter(
    (item) =>
      (!item.ownerOnly || me.role === "owner") && (!item.plannerOnly || canSeePlanner(me.role)),
  ).map((item) => (
    <Link
      key={item.section}
      to={item.to}
      className={active === item.section ? "active" : undefined}
      aria-current={active === item.section ? "page" : undefined}
    >
      {icons && <Icon name={item.icon} />}
      {item.label}
    </Link>
  ));
}

/** Working screens: navigation, no artwork. */
export function AdminShell({ active, children }: { active: AdminSection; children: ReactNode }) {
  const me = useMe();
  const initials = `${me.firstName?.charAt(0) ?? ""}${me.lastName?.charAt(0) ?? ""}`.toUpperCase();
  const shortName = [me.firstName, me.lastName ? `${me.lastName.charAt(0)}.` : null]
    .filter(Boolean)
    .join(" ");
  const roleBadge = (
    <span className={`badge ${me.role === "owner" ? "owner" : "neutral"}`}>
      {ROLE_LABEL[me.role]}
    </span>
  );
  return (
    <div className="admin-shell">
      <aside className="sidebar">
        <div>
          <Link to="/guest" className="script" aria-label={`${EVENT.title}: guest page`}>
            <Monogram className="masthead-mark" />
          </Link>
          <div className="eyebrow">Summer weekend</div>
        </div>
        <nav className="side-nav" aria-label="Event dashboard">
          <p className="eyebrow">Event dashboard</p>
          <NavLinks active={active} icons />
        </nav>
        <div className="side-bottom">
          <p className="side-who">
            <span className="avatar" aria-hidden="true">
              {initials}
            </span>
            {shortName}
          </p>
          {roleBadge}
          <Link className="inline-link" to="/guest">
            Back to guest page <Icon name="next" size={14} />
          </Link>
        </div>
      </aside>
      <div className="admin-main">
        <header className="admin-topbar">
          <span className="eyebrow">Private event / Admin</span>
          <div className="right">
            <Link to="/guest">Guest page</Link>
            {roleBadge}
            <span className="avatar" aria-hidden="true">
              {initials}
            </span>
          </div>
        </header>
        <nav className="admin-mobile-nav" aria-label="Event dashboard">
          <NavLinks active={active} icons={false} />
          <Link to="/guest">Guest page</Link>
        </nav>
        <main id="main" tabIndex={-1} className="admin-content">
          {children}
        </main>
      </div>
    </div>
  );
}

interface PageHeadProps {
  title: string;
  description: ReactNode;
  actions?: ReactNode;
}

export function PageHead({ title, description, actions }: PageHeadProps) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

/** Loading and failure states shared by every admin page. Returns null once data is in. */
export function LoadState<T>({ state, what }: { state: Loaded<T>; what: string }) {
  if (state.failed && !state.data) {
    return (
      <>
        <Notice kind="error" title={`We couldn’t load ${what}.`}>
          Nothing has been changed. Check your connection and try again.
        </Notice>
        <Button block={false} onClick={state.reload}>
          Try again
        </Button>
      </>
    );
  }
  if (!state.data) return <Loading />;
  return null;
}

interface SearchBoxProps {
  value: string;
  onChange: (value: string) => void;
}

export function SearchBox({ value, onChange }: SearchBoxProps) {
  return (
    <div className="search">
      <Icon name="search" size={16} />
      <input
        type="search"
        className="search-field"
        aria-label="Search guests by name, phone or email"
        placeholder="Search by name, phone or email"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
