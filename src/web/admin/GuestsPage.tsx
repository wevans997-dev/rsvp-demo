import { useMemo, useState } from "react";
import type { AdminGuest, AdminGuestsResponse } from "../../shared/admin-api";
import { matchesSearch } from "../../shared/admin-api";
import type { DateOption } from "../../shared/api";
import { fullName } from "../../shared/format";
import { adminApi, exportUrl } from "../api/admin";
import { Icon } from "../components/Icon";
import { Notice } from "../components/Notice";
import { dateText } from "../lib/dates";
import { formatPhone } from "../lib/phone";
import { Link, useLocation } from "../router";
import { AdminShell, LoadState, PageHead, SearchBox } from "./AdminShell";
import { StateBadge } from "./AnswerCell";
import {
  ANSWER_STATES,
  answerState,
  dayParts,
  nameOrPlaceholder,
  ROLE_LABEL,
  useAdminLoad,
} from "./data";

type SortKey = string;
interface Sort {
  key: SortKey;
  descending: boolean;
}

type SortValue = string | number | null;

/** What each column sorts by. Empty values always sort last, whichever direction. */
function sortValue(g: AdminGuest, key: SortKey): SortValue {
  switch (key) {
    case "name":
      return `${g.firstName ?? ""} ${g.lastName ?? ""}`.trim().toLowerCase() || null;
    case "phone":
      return g.phone;
    case "email":
      return g.email?.toLowerCase() ?? null;
    case "signal":
      return g.onSignal === null ? null : g.onSignal ? 0 : 1;
    case "plusOne":
      return g.wantsPlusOne === null
        ? null
        : g.wantsPlusOne
          ? `0${fullName(g.plusOneFirstName, g.plusOneLastName).toLowerCase()}`
          : "1";
    case "verified":
      return g.verifiedAt ? 0 : 1;
    case "signedUp":
      return g.createdAt;
    default: {
      const state = answerState(g.answers[key.replace(/^option:/, "")]);
      return state === "none" ? null : ANSWER_STATES.indexOf(state);
    }
  }
}

function compare(a: SortValue, b: SortValue, descending: boolean): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const order =
    typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
  return descending ? -order : order;
}

function sortGuests(guests: AdminGuest[], sort: Sort): AdminGuest[] {
  return [...guests].sort(
    (a, b) =>
      compare(sortValue(a, sort.key), sortValue(b, sort.key), sort.descending) ||
      compare(sortValue(a, "name"), sortValue(b, "name"), false) ||
      a.id.localeCompare(b.id),
  );
}

interface SortButtonProps {
  label: string;
  sortKey: SortKey;
  sort: Sort;
  onSort: (key: SortKey) => void;
}

function SortButton({ label, sortKey, sort, onSort }: SortButtonProps) {
  const active = sort.key === sortKey;
  return (
    <button
      type="button"
      className={active ? "active" : undefined}
      aria-label={`Sort by ${label}${active ? `, currently ${sort.descending ? "descending" : "ascending"}` : ""}`}
      onClick={() => onSort(sortKey)}
    >
      {label} <span aria-hidden="true">{active ? (sort.descending ? "↓" : "↑") : "↕"}</span>
    </button>
  );
}

function ariaSort(sort: Sort, ...keys: SortKey[]): "ascending" | "descending" | "none" {
  if (!keys.includes(sort.key)) return "none";
  return sort.descending ? "descending" : "ascending";
}

interface TableProps {
  guests: AdminGuest[];
  options: DateOption[];
  sort: Sort;
  onSort: (key: SortKey) => void;
  foot: string;
}

function GuestTable({ guests, options, sort, onSort, foot }: TableProps) {
  const column = (label: string, key: SortKey) => (
    <th scope="col" aria-sort={ariaSort(sort, key)}>
      <SortButton label={label} sortKey={key} sort={sort} onSort={onSort} />
    </th>
  );
  return (
    <>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be reachable by keyboard. */}
      <section className="table-wrap" aria-label="Guest list" tabIndex={0}>
        <table className="guest-table">
          <caption className="sr-only">
            Registered guests. Column headers have buttons that sort the list.
          </caption>
          <thead>
            <tr>
              {column("Name", "name")}
              <th scope="col" aria-sort={ariaSort(sort, "phone", "email")}>
                <SortButton label="Phone" sortKey="phone" sort={sort} onSort={onSort} /> /{" "}
                <SortButton label="Email" sortKey="email" sort={sort} onSort={onSort} />
              </th>
              {column("Signal", "signal")}
              {column("Plus-one", "plusOne")}
              {column("Verified", "verified")}
              {column("Signed up", "signedUp")}
              {options.map((option) => (
                <th
                  key={option.id}
                  scope="col"
                  aria-sort={ariaSort(sort, `option:${option.id}`)}
                  title={dateText(option).title}
                >
                  <SortButton
                    label={option.label}
                    sortKey={`option:${option.id}`}
                    sort={sort}
                    onSort={onSort}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {guests.map((g) => {
              const signedUp = dayParts(g.createdAt);
              return (
                <tr key={g.id}>
                  <th scope="row" className="name">
                    <Link to={`/admin/guests/${encodeURIComponent(g.id)}`}>
                      {nameOrPlaceholder(g)}
                    </Link>
                    {g.role !== "guest" && <small>{ROLE_LABEL[g.role]}</small>}
                  </th>
                  <td>
                    {formatPhone(g.phone)}
                    <small>{g.email ?? "No email yet"}</small>
                  </td>
                  <td>
                    {g.onSignal === null ? "—" : g.onSignal ? "Yes" : "No"}
                    {g.onSignal && g.signalUsername && <small>{g.signalUsername}</small>}
                  </td>
                  <td>
                    {g.wantsPlusOne === null
                      ? "—"
                      : g.wantsPlusOne
                        ? fullName(g.plusOneFirstName, g.plusOneLastName) || "Yes"
                        : "No"}
                    {g.wantsPlusOne && g.plusOnePhone && (
                      <small>{formatPhone(g.plusOnePhone)}</small>
                    )}
                  </td>
                  <td>
                    {g.verifiedAt ? (
                      <span className="badge yes">
                        <span aria-hidden="true">✓</span> Yes
                      </span>
                    ) : (
                      <span className="badge neutral">Not yet</span>
                    )}
                  </td>
                  <td>
                    {signedUp.day}
                    <small>{signedUp.year}</small>
                  </td>
                  {options.map((option) => (
                    <td key={option.id}>
                      <StateBadge state={answerState(g.answers[option.id])} />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="table-foot">{foot}</div>
      </section>
      <p className="table-hint">Scroll sideways for all columns. Open a guest for full details.</p>
    </>
  );
}

function Stat({ label, value, sub }: { label: string; value: number; sub: string }) {
  return (
    <div className="stat">
      <dt className="eyebrow">{label}</dt>
      <dd>
        <span className="num">{value}</span>
        <span className="small">{sub}</span>
      </dd>
    </div>
  );
}

const SORT_NAMES: Record<string, string> = {
  name: "name",
  phone: "phone",
  email: "email",
  signal: "Signal",
  plusOne: "plus-one",
  verified: "verified",
  signedUp: "sign-up date",
};

function sortSummary(sort: Sort, options: DateOption[]): string {
  const option = options.find((o) => `option:${o.id}` === sort.key);
  const name = option ? option.label : (SORT_NAMES[sort.key] ?? sort.key);
  const textual = ["name", "email", "plusOne"].includes(sort.key);
  const direction = textual
    ? sort.descending
      ? "Z–A"
      : "A–Z"
    : sort.descending
      ? "descending"
      : "ascending";
  return `Sorted by ${name} · ${direction}`;
}

function Guests({ data }: { data: AdminGuestsResponse }) {
  const { flash } = useLocation();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>({ key: "name", descending: false });
  const { guests, options } = data;

  const rows = useMemo(
    () =>
      sortGuests(
        guests.filter((g) => matchesSearch(g, query)),
        sort,
      ),
    [guests, query, sort],
  );
  const searching = query.trim() !== "";
  const onSort = (key: SortKey) =>
    setSort((s) => ({ key, descending: s.key === key ? !s.descending : false }));
  const total = guests.length;
  const plural = (n: number) => (n === 1 ? "1 guest" : `${n} guests`);

  return (
    <>
      <PageHead
        title="Guests"
        description="Everyone registered for the weekend."
        actions={
          rows.length > 0 ? (
            <a className="btn secondary small" href={exportUrl(query)} download>
              <Icon name="download" size={16} /> Export CSV
            </a>
          ) : (
            <button type="button" className="btn secondary small" disabled>
              <Icon name="download" size={16} /> Export CSV
            </button>
          )
        }
      />
      {flash === "guest-removed" && (
        <Notice kind="success" icon="check" compact>
          The guest was removed, with everything attached to them.
        </Notice>
      )}
      <dl className="stats">
        <Stat label="Registered" value={total} sub="Guest profiles" />
        <Stat
          label="Verified"
          value={guests.filter((g) => g.verifiedAt).length}
          sub="Mobile numbers"
        />
        <Stat
          label="Complete"
          value={guests.filter((g) => g.detailsComplete && g.availabilityComplete).length}
          sub="Details + all dates"
        />
      </dl>
      <div className="toolbar">
        <SearchBox value={query} onChange={setQuery} />
        <div className="toolbar-meta" role="status">
          {searching ? `${rows.length} of ${plural(total)} match · ` : ""}
          {sortSummary(sort, options)}
        </div>
      </div>
      {total === 0 ? (
        <section className="card">
          <div className="empty">
            <div className="icon">
              <Icon name="users" size={24} />
            </div>
            <h2>Your guest list starts here.</h2>
            <p>Registrations will appear as people verify their number and sign up.</p>
            <Link className="btn secondary" to="/admin/dates">
              Review date options
            </Link>
          </div>
        </section>
      ) : rows.length === 0 ? (
        <section className="card">
          <div className="empty">
            <div className="icon">
              <Icon name="search" size={24} />
            </div>
            <h2>No matching guests</h2>
            <p>Nobody’s name, phone or email matches that search.</p>
            <button type="button" className="btn secondary" onClick={() => setQuery("")}>
              Clear search
            </button>
          </div>
        </section>
      ) : (
        <GuestTable
          guests={rows}
          options={options}
          sort={sort}
          onSort={onSort}
          foot={
            searching
              ? `${rows.length} of ${plural(total)} · Matching search`
              : `${plural(total)} · All rows shown`
          }
        />
      )}
    </>
  );
}

export function GuestsPage() {
  const state = useAdminLoad(adminApi.guests);
  return (
    <AdminShell active="guests">
      {state.data ? (
        <Guests data={state.data} />
      ) : (
        <LoadState state={state} what="the guest list" />
      )}
    </AdminShell>
  );
}
