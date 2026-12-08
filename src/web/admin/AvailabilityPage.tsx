import { useMemo, useState } from "react";
import type { AdminGuestsResponse } from "../../shared/admin-api";
import { matchesSearch } from "../../shared/admin-api";
import { adminApi } from "../api/admin";
import { Icon } from "../components/Icon";
import { dateText } from "../lib/dates";
import { Link } from "../router";
import { AdminShell, LoadState, PageHead, SearchBox } from "./AdminShell";
import { StateBadge } from "./AnswerCell";
import {
  ANSWER_STATES,
  answerState,
  countStates,
  fullName,
  nameOrPlaceholder,
  STATE_LABEL,
  useAdminLoad,
} from "./data";

function Grid({ data }: { data: AdminGuestsResponse }) {
  const [query, setQuery] = useState("");
  const { guests, options, lockedOptionId } = data;

  // Rows and totals are both derived from this one list, so they can never disagree.
  const rows = useMemo(
    () =>
      guests
        .filter((g) => matchesSearch(g, query))
        .sort(
          (a, b) =>
            // Guests who have not given a name yet go last.
            Number(!fullName(a)) - Number(!fullName(b)) || fullName(a).localeCompare(fullName(b)),
        ),
    [guests, query],
  );
  const totals = useMemo(
    () => options.map((option) => ({ option, counts: countStates(rows, option.id) })),
    [options, rows],
  );
  const searching = query.trim() !== "";
  const answered = totals.reduce((sum, t) => sum + rows.length - t.counts.none, 0);
  const guestCount = guests.length === 1 ? "1 guest" : `${guests.length} guests`;
  const scope = searching
    ? `Filtered: ${rows.length} of ${guestCount} matching “${query.trim()}”`
    : `All ${guestCount}`;
  const locked = options.find((o) => o.id === lockedOptionId);

  return (
    <>
      <PageHead title="Availability" description="Compare replies before choosing the weekend." />
      {locked && (
        <div className="notice success">
          <Icon name="lock" />
          <div>
            <strong>Locked in: {dateText(locked).title}</strong>
            This is the event date. Guests can no longer edit their details or availability.{" "}
            <Link to="/admin/dates">Manage in date options</Link>
          </div>
        </div>
      )}
      {options.length === 0 ? (
        <section className="card">
          <div className="empty">
            <div className="icon">
              <Icon name="calendar" size={24} />
            </div>
            <h2>No date options yet</h2>
            <p>Add the weekends guests can respond to, and their answers will appear here.</p>
            <Link className="btn secondary" to="/admin/dates">
              Add date options
            </Link>
          </div>
        </section>
      ) : (
        <>
          <div className="date-stats">
            {totals.map(({ option, counts }) => {
              const text = dateText(option);
              return (
                <section
                  key={option.id}
                  className="date-stat"
                  aria-label={`Totals for ${text.title}`}
                >
                  <h2>
                    {text.title}
                    {option.id === lockedOptionId && <span className="badge yes">Locked in</span>}
                  </h2>
                  <p>
                    {[text.range, option.note, option.isOpen ? null : "Closed"]
                      .filter(Boolean)
                      .join(" · ") || "Open for responses"}
                  </p>
                  <dl className="date-counts">
                    {ANSWER_STATES.map((state) => (
                      <div key={state} className={state}>
                        <dt className="small">{STATE_LABEL[state]}</dt>
                        <dd className="num">{counts[state]}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              );
            })}
          </div>
          <div className="toolbar">
            <SearchBox value={query} onChange={setQuery} />
            <span className="toolbar-meta" role="status">
              {scope} · {answered === 1 ? "1 answer" : `${answered} answers`}
            </span>
          </div>
          <p className="scope-line">Totals count the rows shown below. {scope}.</p>
          <div className="legend" aria-hidden="true">
            <span>
              <StateBadge state="yes" /> Available
            </span>
            <span>
              <StateBadge state="maybe" /> Tentative
            </span>
            <span>
              <StateBadge state="no" /> Unavailable
            </span>
            <span>
              <StateBadge state="none" /> No reply for that date
            </span>
          </div>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be reachable by keyboard. */}
          <section className="table-wrap" aria-label="Availability grid" tabIndex={0}>
            <table className="availability-table">
              <caption className="sr-only">
                Each guest’s answer for each date option. {scope}.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Guest</th>
                  {options.map((option) => {
                    const text = dateText(option);
                    return (
                      <th key={option.id} scope="col">
                        {text.title}
                        <small>
                          {[text.range, option.id === lockedOptionId ? "Locked in" : null]
                            .filter(Boolean)
                            .join(" · ") || (option.isOpen ? "Open" : "Closed")}
                        </small>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rows.map((g) => (
                  <tr key={g.id}>
                    <th scope="row" className="name">
                      <Link to={`/admin/guests/${encodeURIComponent(g.id)}`}>
                        {nameOrPlaceholder(g)}
                      </Link>
                    </th>
                    {options.map((option) => (
                      <td key={option.id}>
                        <StateBadge state={answerState(g.answers[option.id])} />
                      </td>
                    ))}
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <th scope="row" className="name">
                      {searching ? "No matching guests" : "No guests yet"}
                    </th>
                    <td colSpan={options.length}>
                      {searching && (
                        <button type="button" className="link-button" onClick={() => setQuery("")}>
                          Clear search
                        </button>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="total">
                  <th scope="row">Totals</th>
                  {totals.map(({ option, counts }) => (
                    <td key={option.id}>
                      {ANSWER_STATES.map((state) => (
                        <span key={state}>
                          {counts[state]} {STATE_LABEL[state]}
                        </span>
                      ))}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </section>
          <p className="table-hint">
            Names stay pinned as you scroll sideways. Unanswered dates are never counted as No.
          </p>
        </>
      )}
    </>
  );
}

export function AvailabilityGridPage() {
  const state = useAdminLoad(adminApi.guests);
  return (
    <AdminShell active="availability">
      {state.data ? <Grid data={state.data} /> : <LoadState state={state} what="availability" />}
    </AdminShell>
  );
}
