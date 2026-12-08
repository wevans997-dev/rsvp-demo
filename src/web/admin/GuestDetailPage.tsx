import { useCallback, useState } from "react";
import type { AdminGuestDetailResponse, AuditEntry } from "../../shared/admin-api";
import type { DateOption, DeliveryStatus, Role } from "../../shared/api";
import { fullName } from "../../shared/format";
import { adminApi } from "../api/admin";
import { ConfirmDialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { Notice } from "../components/Notice";
import { dateText } from "../lib/dates";
import { formatPhone } from "../lib/phone";
import { Link, useNavigate } from "../router";
import { AdminShell, LoadState } from "./AdminShell";
import { StateBadge } from "./AnswerCell";
import {
  answerState,
  formatDateTime,
  formatDay,
  nameOrPlaceholder,
  ROLE_LABEL,
  TIME_ZONE,
  useAdminLoad,
} from "./data";

const ACTION_LABEL: Record<string, string> = {
  role_changed: "Role changed",
  guest_verified: "Mobile number verified",
  details_saved: "Profile saved",
  availability_saved: "Availability saved",
};

/** Unknown actions still read sensibly: "some_new_action" becomes "Some new action". */
function actionLabel(action: string): string {
  const known = ACTION_LABEL[action];
  if (known) return known;
  const words = action.replaceAll("_", " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Activity";
}

const DELIVERY_LABEL: Record<DeliveryStatus, string> = {
  sent: "Sent",
  queued: "Queued",
  failed: "Failed",
  none: "Not sent yet",
};

function Activity({ entries }: { entries: AuditEntry[] }) {
  return (
    <section className="card">
      <h2>Activity</h2>
      {entries.length === 0 ? (
        <p className="small muted activity-empty">No admin actions recorded for this guest.</p>
      ) : (
        <ul className="activity">
          {entries.map((entry) => (
            <li key={entry.id}>
              {actionLabel(entry.action)}
              {entry.detail && <span className="activity-detail">{entry.detail}</span>}
              <small>
                {formatDateTime(entry.at)} · by {entry.actorName ?? "a removed account"}
              </small>
            </li>
          ))}
        </ul>
      )}
      <p className="small muted">Times shown in {TIME_ZONE}.</p>
    </section>
  );
}

interface AccessProps {
  detail: AdminGuestDetailResponse;
  onChanged: (detail: AdminGuestDetailResponse) => void;
}

type AssignableRole = AdminGuestDetailResponse["assignableRoles"][number];

const ROLE_ORDER: AssignableRole[] = ["guest", "admin", "super_admin"];
const ROLE_HELP: Record<AssignableRole, string> = {
  guest: "Event details and their own availability.",
  admin: "Manage guests, availability and date options.",
  super_admin: "All admin tools, plus the private invite planner and confirming people.",
};

interface RoleChange {
  title: string;
  confirmLabel: string;
  danger: boolean;
  body: string;
  recorded: string;
}

/** What the confirmation says for each change: who it is, and what they gain or lose. */
function describeChange(from: Role, to: AssignableRole, name: string, first: string): RoleChange {
  const granted = "The audit log will show you as the person who granted access.";
  const removed = "The audit log will show you as the person who removed access.";
  if (to === "super_admin") {
    return {
      title: `Make ${first} a Super Admin?`,
      confirmLabel: "Grant access",
      danger: false,
      body: `${name} will be able to see and edit the private invite planner: every position, private note, tag and group, including their own card. They can confirm people by hand, and keep every admin tool. Only you can grant or remove Super Admin.`,
      recorded: granted,
    };
  }
  if (to === "admin" && from === "super_admin") {
    return {
      title: `Remove ${first}’s Super Admin access?`,
      confirmLabel: "Remove access",
      danger: true,
      body: `${name} will no longer be able to see or edit the private invite planner. They stay an admin and keep the guest list, availability and date options.`,
      recorded: removed,
    };
  }
  if (to === "admin") {
    return {
      title: `Give ${first} dashboard access?`,
      confirmLabel: "Grant access",
      danger: false,
      body: `${name} will be able to view all guests’ contact details and availability, export the guest list, manage dates and grant dashboard access. They will not see the private invite planner.`,
      recorded: granted,
    };
  }
  return {
    title: `Remove ${first}’s dashboard access?`,
    confirmLabel: "Remove access",
    danger: true,
    body: `${name} will no longer be able to view guests’ contact details and availability, export the guest list, manage dates or grant dashboard access${
      from === "super_admin" ? ", and will lose the private invite planner" : ""
    }. Their own guest page is not affected.`,
    recorded: removed,
  };
}

function EventRole({ detail, onChanged }: AccessProps) {
  const { guest, canChangeRole, assignableRoles } = detail;
  const [choice, setChoice] = useState<AssignableRole | null>(null);
  const [confirming, setConfirming] = useState(false);
  const first = guest.firstName || "this guest";
  const name = nameOrPlaceholder(guest);
  const options = ROLE_ORDER.filter(
    (role) => assignableRoles.includes(role) || role === guest.role,
  );
  const selected = choice ?? guest.role;
  const pending = choice !== null && choice !== guest.role ? choice : null;
  const change = pending ? describeChange(guest.role, pending, name, first) : null;

  async function save() {
    if (!pending) return;
    const response = await adminApi.setRole(guest.id, { role: pending });
    setConfirming(false);
    setChoice(null);
    onChanged({ ...detail, guest: response.guest });
  }

  return (
    <section className="card">
      <h2>Event role</h2>
      {canChangeRole ? (
        <>
          <p className="small muted card-lead">
            Choose what {first} can see and do. Every change asks you to confirm.
          </p>
          <div className="role-choices" role="radiogroup" aria-label={`Event role for ${name}`}>
            {options.map((role) => (
              <label key={role} className="role-choice">
                <input
                  type="radio"
                  name="event-role"
                  value={role}
                  checked={selected === role}
                  disabled={!assignableRoles.includes(role)}
                  onChange={() => setChoice(role)}
                />
                <span>
                  <strong>{ROLE_LABEL[role]}</strong>
                  <small>{ROLE_HELP[role]}</small>
                </span>
              </label>
            ))}
          </div>
          <button
            type="button"
            className="btn small"
            disabled={!pending}
            onClick={() => setConfirming(true)}
          >
            Save role
          </button>
          <p className="small muted">Every role change is recorded with who made it and when.</p>
        </>
      ) : (
        <>
          <p className="role-fixed">
            <span className={`badge ${guest.role === "owner" ? "owner" : "neutral"}`}>
              {ROLE_LABEL[guest.role]}
            </span>
          </p>
          <Notice
            compact
            icon="shield"
            title={
              guest.role === "owner"
                ? "Owner role is protected."
                : guest.role === "super_admin"
                  ? "Super Admin role is protected."
                  : "This role can’t be changed here."
            }
            announce="none"
          >
            {guest.role === "owner"
              ? "The owner has every permission, including the invite planner, and can’t be changed by anyone."
              : guest.role === "super_admin"
                ? "Only the owner can grant or remove Super Admin."
                : "You can’t change this account’s role."}
          </Notice>
        </>
      )}
      {confirming && change && (
        <ConfirmDialog
          title={change.title}
          confirmLabel={change.confirmLabel}
          danger={change.danger}
          onConfirm={save}
          onClose={() => setConfirming(false)}
        >
          <p>{change.body}</p>
          <Notice compact icon="shield" title="This change will be recorded." announce="none">
            {change.recorded}
          </Notice>
        </ConfirmDialog>
      )}
    </section>
  );
}

function RemoveGuest({ detail }: { detail: AdminGuestDetailResponse }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const name = nameOrPlaceholder(detail.guest);

  async function remove() {
    await adminApi.deleteGuest(detail.guest.id);
    navigate("/admin/guests", { flash: "guest-removed" });
  }

  return (
    <section className="card danger-zone">
      <h2>Remove this guest</h2>
      <p className="small muted card-lead">
        Deletes their profile, answers, note and sign-ins. They could sign up again with the event
        password.
      </p>
      <button type="button" className="btn danger small" onClick={() => setOpen(true)}>
        Remove this guest
      </button>
      {open && (
        <ConfirmDialog
          title={`Remove ${name}?`}
          confirmLabel="Remove guest"
          cancelLabel="Keep guest"
          danger
          onConfirm={remove}
          onClose={() => setOpen(false)}
        >
          <p>
            Everything attached to {name} is deleted: their contact details, plus-one, availability
            answers, note, consent record and sign-ins.
          </p>
          <Notice kind="error" compact title="This cannot be undone." announce="none">
            The removal is recorded in the audit log with your name.
          </Notice>
        </ConfirmDialog>
      )}
    </section>
  );
}

function Detail({ detail, options, onChanged }: AccessProps & { options: DateOption[] }) {
  const { guest } = detail;
  const signal =
    guest.onSignal === null
      ? "Not answered"
      : guest.onSignal
        ? `Yes · ${guest.signalUsername ?? "mobile number"}`
        : "No";
  const plusOne =
    guest.wantsPlusOne === null
      ? "Not answered"
      : guest.wantsPlusOne
        ? [
            "Requested",
            fullName(guest.plusOneFirstName, guest.plusOneLastName),
            guest.plusOnePhone && formatPhone(guest.plusOnePhone),
          ]
            .filter(Boolean)
            .join(" · ")
        : "Not requested";
  const consent = detail.consentAt
    ? `Texts and emails · ${formatDateTime(detail.consentAt)}${
        detail.consentVersion ? ` · wording ${detail.consentVersion}` : ""
      }`
    : "Not given yet";
  const profile: [string, string][] = [
    ["Mobile", formatPhone(guest.phone)],
    ["Email", guest.email ?? "Not given yet"],
    ["Signal", signal],
    ["Plus-one", plusOne],
    ["Consent", consent],
    ["Confirmation email", DELIVERY_LABEL[detail.notifications.email]],
  ];

  return (
    <>
      <Link className="back" to="/admin/guests">
        <Icon name="arrow" /> All guests
      </Link>
      <div className="page-head">
        <div>
          <h1>{nameOrPlaceholder(guest)}</h1>
          <p>
            Registered {formatDay(guest.createdAt)} ·{" "}
            {guest.verifiedAt ? "Mobile verified" : "Mobile not verified"}
          </p>
        </div>
        <div className="page-actions">
          <span className={`badge ${guest.role === "owner" ? "owner" : "neutral"}`}>
            {ROLE_LABEL[guest.role]}
          </span>
        </div>
      </div>
      <div className="admin-grid">
        <div className="small-stack">
          <section className="card">
            <div className="card-title">
              <h2>Profile</h2>
              {guest.verifiedAt ? (
                <span className="badge yes">
                  <span aria-hidden="true">✓</span> Verified
                </span>
              ) : (
                <span className="badge neutral">Not verified</span>
              )}
            </div>
            <dl className="detail-grid">
              {profile.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <p className="small muted read-only-note">
              Read-only. Guests change their own details from their guest page.
            </p>
          </section>
          <section className="card">
            <h2>Availability</h2>
            <ul className="summary-list">
              {options.map((option) => (
                <li key={option.id} className="summary-row">
                  <span>
                    {dateText(option).title}
                    {dateText(option).range && <small>{dateText(option).range}</small>}
                  </span>
                  <StateBadge state={answerState(guest.answers[option.id])} />
                </li>
              ))}
            </ul>
            <p className="small muted">Guest note</p>
            <p className="small note-text">{detail.note || "No note added."}</p>
          </section>
        </div>
        <div className="small-stack">
          <EventRole detail={detail} onChanged={onChanged} />
          <Activity entries={detail.activity} />
          {detail.canDelete && <RemoveGuest detail={detail} />}
        </div>
      </div>
    </>
  );
}

export function GuestDetailPage({ guestId }: { guestId: string }) {
  const load = useCallback(
    () =>
      // The detail response has answers but not the option labels, so both are loaded together.
      Promise.all([adminApi.guest(guestId), adminApi.dates()]).then(([detail, dates]) => ({
        detail,
        options: dates.options,
      })),
    [guestId],
  );
  const state = useAdminLoad(load);

  return (
    <AdminShell active="guests">
      {state.missing ? (
        <div className="center-state">
          <h1>That guest isn’t here.</h1>
          <p>They may have been removed. Their details are no longer stored.</p>
          <Link className="btn secondary" to="/admin/guests">
            All guests
          </Link>
        </div>
      ) : state.data ? (
        <Detail
          detail={state.data.detail}
          options={state.data.options}
          onChanged={(detail) => {
            // Show the confirmed role at once, then reload so the activity list includes it.
            if (state.data) state.setData({ ...state.data, detail });
            state.reload();
          }}
        />
      ) : (
        <LoadState state={state} what="this guest" />
      )}
    </AdminShell>
  );
}
