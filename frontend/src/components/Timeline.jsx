import { Fragment, useMemo, useState, useEffect } from 'react';
import '../styles/timeline-failures.css';
import {
  Activity,
  ArrowDownToLine,
  Clock3,
  Info,
  ChevronDown,
  AlertTriangle,
  RefreshCw,
  CircleHelp,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';

const integerFormat = new Intl.NumberFormat('en-IN');
const ITEMS_PER_PAGE = 30;

function formatTime(value, timezone) {
  if (!value) return '—';

  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone || 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(new Date(value));
}

function formatObserved(value, timezone) {
  if (!value) return '—';

  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone || 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(new Date(value));
}

function formatAttemptTime(value, timezone) {
  if (!value) return 'Time unavailable';

  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone || 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  }).format(new Date(value));
}

/* =========================================================
   HOURLY ROW COLOUR GROUPING

   Rows belonging to the same recorded starting hour receive
   the same background colour.

   The colours alternate between:
   1. Pure white
   2. Soft grey

   Example:
   1:10 - 2:10 -> White
   1:20 - 2:20 -> White

   3:35 - 4:35 -> Grey
   3:45 - 4:45 -> Grey

   4:05 - 5:05 -> White
   4:16 - 5:16 -> White

   Grouping uses windowStart in the tracker's timezone.
========================================================= */

function getHourBucketKey(value, timezone) {
  if (!value) return null;

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);

  const dateParts = {};

  parts.forEach(({ type, value }) => {
    dateParts[type] = value;
  });

  return [
    dateParts.year,
    dateParts.month,
    dateParts.day,
    dateParts.hour
  ].join('-');
}

/*
  Creates a map:

  snapshot ID -> hourly colour class

  Snapshots are sorted chronologically before assigning colours.
  This ensures that the colour pattern remains consistent even
  though the visible timeline displays newest observations first.
*/

function buildHourlyColorGroups(snapshots, timezone) {
  const chronologicalSnapshots = [...snapshots].sort((a, b) => {
    const aTime = new Date(
      a.windowStart || a.observedAt
    ).getTime();

    const bTime = new Date(
      b.windowStart || b.observedAt
    ).getTime();

    return (
      (Number.isNaN(aTime) ? 0 : aTime) -
      (Number.isNaN(bTime) ? 0 : bTime)
    );
  });

  const hourColorMap = new Map();
  const snapshotColorMap = new Map();

  chronologicalSnapshots.forEach((snapshot) => {
    const snapshotId = String(snapshot._id);

    const hourKey = getHourBucketKey(
      snapshot.windowStart || snapshot.observedAt,
      timezone
    );

    /*
      If a valid hour cannot be determined, use white.
    */

    if (!hourKey) {
      snapshotColorMap.set(snapshotId, 'hour-band-white');
      return;
    }

    /*
      Assign a colour only when a new recorded hour is found.

      First distinct hour  -> White
      Second distinct hour -> Grey
      Third distinct hour  -> White
      Fourth distinct hour -> Grey
      And so on.
    */

    if (!hourColorMap.has(hourKey)) {
      const isWhiteHour = hourColorMap.size % 2 === 0;

      hourColorMap.set(
        hourKey,
        isWhiteHour ? 'hour-band-white' : 'hour-band-muted'
      );
    }

    /*
      Every observation belonging to this hour gets
      the same colour.
    */

    snapshotColorMap.set(
      snapshotId,
      hourColorMap.get(hourKey)
    );
  });

  return snapshotColorMap;
}

/* =========================================================
   FAILURE GROUPING
========================================================= */

function buildFailureGroups(snapshots, attempts) {
  const orderedSnapshots = [...snapshots].sort(
    (a, b) => new Date(a.observedAt) - new Date(b.observedAt)
  );

  const orderedAttempts = [...attempts].sort(
    (a, b) => new Date(a.attemptedAt) - new Date(b.attemptedAt)
  );

  const successfulAttempts = orderedAttempts.filter((attempt) =>
    ['SUCCESS', 'NEEDS_REVIEW'].includes(attempt.status)
  );

  const matchedCount = Math.min(
    orderedSnapshots.length,
    successfulAttempts.length
  );

  const snapshotOffset = orderedSnapshots.length - matchedCount;

  const groups = new Map();
  let pendingFailures = [];
  let successIndex = 0;

  orderedAttempts.forEach((attempt) => {
    if (attempt.status === 'FAILED') {
      pendingFailures.push(attempt);
      return;
    }

    if (!['SUCCESS', 'NEEDS_REVIEW'].includes(attempt.status)) return;

    const snapshotIndex = snapshotOffset + successIndex;

    if (
      snapshotIndex >= 0 &&
      snapshotIndex < orderedSnapshots.length
    ) {
      groups.set(String(orderedSnapshots[snapshotIndex]._id), {
        failures: pendingFailures,
        possiblyTruncated:
          attempts.length >= 100 && successIndex === 0
      });
    }

    pendingFailures = [];
    successIndex += 1;
  });

  return groups;
}

/* =========================================================
   FAILURE DETAILS
========================================================= */

function FailureDetails({ failures, timezone, possiblyTruncated }) {
  if (!failures.length && !possiblyTruncated) {
    return (
      <div className="failure-detail-empty">
        <span className="failure-detail-empty-icon">
          <Info size={15} />
        </span>

        <div>
          <strong>
            No failed attempts recorded before this success
          </strong>

          <span>
            This observation was collected without a preceding failed
            attempt in the available attempt history.
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="failure-detail-content">
      <div className="failure-detail-summary">
        <div>
          <span className="failure-summary-label">
            FAILED COLLECTION ATTEMPTS
          </span>

          <strong>
            {possiblyTruncated ? `${failures.length}+` : failures.length}
          </strong>
        </div>

        <span className="failure-summary-caption">
          {possiblyTruncated
            ? 'Visible failures; earlier history may be outside the API limit'
            : 'Exact error details returned by the collector'}
        </span>
      </div>

      {possiblyTruncated && (
        <div className="failure-history-warning">
          <AlertTriangle size={14} />

          <span>
            The API provides only the latest 100 attempts. Earlier failures
            before this visible history may not be included in this count.
          </span>
        </div>
      )}

      <div className="failure-attempt-list">
        {failures.map((attempt, index) => (
          <article
            className="failure-attempt-card"
            key={attempt._id || `${attempt.attemptedAt}-${index}`}
          >
            <div className="failure-attempt-index">
              {String(index + 1).padStart(2, '0')}
            </div>

            <div className="failure-attempt-main">
              <div className="failure-attempt-topline">
                <strong>Attempt {index + 1}</strong>

                <time>
                  {formatAttemptTime(attempt.attemptedAt, timezone)}
                </time>
              </div>

              <p>
                {attempt.errorMessage ||
                  'The backend did not provide an error message for this failed attempt.'}
              </p>

              <div className="failure-attempt-meta">
                {attempt.errorCode && (
                  <span className="failure-code">
                    {attempt.errorCode}
                  </span>
                )}

                {attempt.nextRetryAt && (
                  <span className="failure-retry">
                    <RefreshCw size={11} />
                    Retry scheduled:{' '}
                    {formatAttemptTime(attempt.nextRetryAt, timezone)}
                  </span>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>

      <div className="failure-detail-footnote">
        <CircleHelp size={12} />

        <span>
          Error text is shown as recorded by the backend; no cause is inferred
          when the collector did not return one.
        </span>
      </div>
    </div>
  );
}

/* =========================================================
   PAGINATION HELPER
========================================================= */

function getPaginationPages(currentPage, totalPages) {
  if (totalPages <= 0) return [];

  const pages = new Set();

  pages.add(1);
  pages.add(totalPages);

  for (
    let page = currentPage - 1;
    page <= currentPage + 1;
    page++
  ) {
    if (page >= 1 && page <= totalPages) {
      pages.add(page);
    }
  }

  return [...pages].sort((a, b) => a - b);
}

/* =========================================================
   MAIN TIMELINE COMPONENT
========================================================= */

export default function Timeline({
  tracker,
  snapshots = [],
  attempts = [],
  onExport
}) {
  const [expandedRows, setExpandedRows] = useState(() => new Set());
  const [currentPage, setCurrentPage] = useState(1);

  /* FAILURE GROUPS */

  const failureGroups = useMemo(
    () => buildFailureGroups(snapshots, attempts),
    [snapshots, attempts]
  );

  /* HOURLY ROW COLOURS */

  const hourlyColorGroups = useMemo(
    () =>
      buildHourlyColorGroups(
        snapshots,
        tracker?.timezone
      ),
    [snapshots, tracker?.timezone]
  );

  /* CHRONOLOGICAL ORDER */

  const displayedSnapshots = useMemo(
    () => [...snapshots].reverse(),
    [snapshots]
  );

  /* PAGINATION */

  const totalPages = Math.ceil(
    displayedSnapshots.length / ITEMS_PER_PAGE
  );

  const paginatedSnapshots = useMemo(() => {
    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;

    return displayedSnapshots.slice(
      startIndex,
      startIndex + ITEMS_PER_PAGE
    );
  }, [displayedSnapshots, currentPage]);

  const startObservation = displayedSnapshots.length
    ? (currentPage - 1) * ITEMS_PER_PAGE + 1
    : 0;

  const endObservation = Math.min(
    currentPage * ITEMS_PER_PAGE,
    displayedSnapshots.length
  );

  const emptyRowsCount = Math.max(
    0,
    ITEMS_PER_PAGE - paginatedSnapshots.length
  );

  const paginationPages = useMemo(
    () => getPaginationPages(currentPage, totalPages),
    [currentPage, totalPages]
  );

  /*
    Reset pagination when the latest observation changes.
    This avoids resetting merely because the parent recreates an array.
  */

  const latestSnapshotId =
    snapshots.length > 0
      ? String(snapshots[snapshots.length - 1]._id)
      : null;

  useEffect(() => {
    setCurrentPage(1);
    setExpandedRows(new Set());
  }, [snapshots.length, latestSnapshotId]);

  /* ROW EXPANSION */

  const toggleRow = (id) => {
    setExpandedRows((current) => {
      const next = new Set(current);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });
  };

  /* PAGE NAVIGATION */

  const goToPage = (page) => {
    if (page < 1 || page > totalPages || page === currentPage) {
      return;
    }

    setCurrentPage(page);
    setExpandedRows(new Set());
  };

  /* =======================================================
     RENDER
  ======================================================= */

  return (
    <section className="panel timeline-panel" id="timeline">

      {/* HEADER */}

      <div className="panel-heading timeline-heading">
        <div>
          <div className="eyebrow">
            OBSERVATION LOG <span className="eyebrow-line" />
          </div>

          <h2>Ticket timeline</h2>

          <p>
            Every row is a separate snapshot of the previous 60 minutes.
          </p>
        </div>

        <button
          className="outline-button"
          onClick={onExport}
          disabled={!tracker || snapshots.length === 0}
        >
          <ArrowDownToLine size={15} />
          Export CSV
        </button>
      </div>

      {/* TRACKER CONTEXT */}

      {tracker && (
        <div className="timeline-context">
          <div className="context-dot" />

          <span>
            Showing <b>{tracker.movieLabel || 'Untitled tracker'}</b>
          </span>

          <span className="context-divider" />

          <span>{tracker.timezone}</span>

          <span className="context-spacer" />

          <span className="observation-count">
            {snapshots.length} observations
          </span>
        </div>
      )}

      {/* OBSERVATION TABLE */}

      {snapshots.length > 0 ? (
        <>
          <div className="table-scroll">
            <table className="observation-table">
              <thead>
                <tr>
                  <th>NO.</th>
                  <th>ESTIMATED ONE-HOUR PERIOD</th>
                  <th>TICKETS SOLD</th>
                  <th>FAILED ATTEMPTS BEFORE SUCCESS</th>
                  <th>OBSERVATION TIME</th>
                </tr>
              </thead>

              <tbody>
                {/* REAL OBSERVATIONS */}

                {paginatedSnapshots.map((snapshot, index) => {
                  const id = String(snapshot._id);
                  const group = failureGroups.get(id);
                  const expanded = expandedRows.has(id);
                  const hasAttemptRecord = Boolean(group);
                  const failures = group?.failures || [];

                  /*
                    Get the colour assigned to this snapshot's
                    recorded starting hour.
                  */

                  const hourColorClass =
                    hourlyColorGroups.get(id) || 'hour-band-white';

                  return (
                    <Fragment key={id}>
                      <tr
                        className={`
                          ${hourColorClass}
                          ${expanded ? 'observation-row-expanded' : ''}
                        `.trim()}
                      >
                        <td>
                          <span className="row-number">
                            {String(
                              startObservation + index
                            ).padStart(2, '0')}
                          </span>
                        </td>

                        <td>
                          <div className="period-cell">
                            <Clock3 size={14} />

                            <span>
                              {formatTime(
                                snapshot.windowStart,
                                tracker?.timezone
                              )}

                              <i> — </i>

                              {formatTime(
                                snapshot.windowEnd,
                                tracker?.timezone
                              )}
                            </span>
                          </div>
                        </td>

                        <td>
                          <div className="count-cell">
                            <strong>
                              {snapshot.ticketsSold == null
                                ? 'Needs review'
                                : integerFormat.format(
                                    snapshot.ticketsSold
                                  )}
                            </strong>

                            <span
                              className={`precision ${String(
                                snapshot.precision || 'REVIEW'
                              ).toLowerCase()}`}
                            >
                              {snapshot.precision === 'APPROXIMATE'
                                ? '≈'
                                : snapshot.precision === 'REVIEW' ||
                                    !snapshot.precision
                                  ? 'Review'
                                  : 'Exact'}
                            </span>

                            {snapshot.sourceProvider === 'MOCK' && (
                              <span className="sample-chip">
                                SAMPLE
                              </span>
                            )}
                          </div>
                        </td>

                        <td>
                          {hasAttemptRecord ? (
                            <button
                              type="button"
                              className={`failed-attempt-toggle ${
                                failures.length
                                  ? 'has-failures'
                                  : 'no-failures'
                              } ${expanded ? 'is-expanded' : ''}`}
                              onClick={() => toggleRow(id)}
                              aria-expanded={expanded}
                              aria-label={`${
                                expanded ? 'Hide' : 'Show'
                              } ${failures.length} failed attempts before this successful observation`}
                            >
                              <span className="failed-attempt-count">
                                {group.possiblyTruncated
                                  ? `${failures.length}+`
                                  : failures.length}
                              </span>

                              <span className="failed-attempt-action">
                                {expanded
                                  ? 'Hide details'
                                  : failures.length
                                    ? 'View reasons'
                                    : 'No failures'}
                              </span>

                              <ChevronDown size={13} />
                            </button>
                          ) : (
                            <span
                              className="attempt-data-unavailable"
                              title="The successful attempt is outside the latest 100 attempt records"
                            >
                              Not available
                            </span>
                          )}
                        </td>

                        <td>
                          <span className="observed-cell">
                            {formatObserved(
                              snapshot.observedAt,
                              tracker?.timezone
                            )}
                          </span>
                        </td>
                      </tr>

                      {/* FAILURE DETAILS */}

                      {expanded && hasAttemptRecord && (
                        <tr
                          className={`failure-details-row ${hourColorClass}`}
                        >
                          <td colSpan={5}>
                            <div className="failure-details-panel">
                              <FailureDetails
                                failures={failures}
                                timezone={tracker?.timezone}
                                possiblyTruncated={
                                  group.possiblyTruncated
                                }
                              />
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}

                {/* INVISIBLE PLACEHOLDER ROWS */}

                {Array.from({ length: emptyRowsCount }).map(
                  (_, index) => (
                    <tr
                      key={`empty-${currentPage}-${index}`}
                      className="pagination-empty-row"
                      aria-hidden="true"
                    >
                      <td colSpan={5}>&nbsp;</td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>

          {/* PAGINATION */}

          {totalPages > 1 && (
            <div className="timeline-pagination">

              <div className="pagination-info">
                Showing{' '}
                <strong>
                  {startObservation}–{endObservation}
                </strong>{' '}
                of{' '}
                <strong>{displayedSnapshots.length}</strong> observations
              </div>

              <div className="pagination-controls">

                {/* PREVIOUS */}

                <button
                  type="button"
                  className="pagination-button"
                  disabled={currentPage === 1}
                  onClick={() => goToPage(currentPage - 1)}
                  aria-label="Previous page"
                >
                  <ChevronLeft size={15} />
                  <span>Previous</span>
                </button>

                {/* PAGE NUMBERS */}

                {paginationPages.map((page, index) => {
                  const previousPage = paginationPages[index - 1];

                  return (
                    <Fragment key={page}>
                      {previousPage &&
                        page - previousPage > 1 && (
                          <span className="pagination-ellipsis">
                            ...
                          </span>
                        )}

                      <button
                        type="button"
                        className={`pagination-page ${
                          currentPage === page ? 'active' : ''
                        }`}
                        onClick={() => goToPage(page)}
                        aria-current={
                          currentPage === page ? 'page' : undefined
                        }
                      >
                        {page}
                      </button>
                    </Fragment>
                  );
                })}

                {/* NEXT */}

                <button
                  type="button"
                  className="pagination-button"
                  disabled={currentPage === totalPages}
                  onClick={() => goToPage(currentPage + 1)}
                  aria-label="Next page"
                >
                  <span>Next</span>
                  <ChevronRight size={15} />
                </button>

              </div>
            </div>
          )}
        </>
      ) : (

        /* EMPTY STATE */

        <div className="timeline-empty">
          <div className="timeline-empty-icon">
            <Activity size={22} />
          </div>

          <strong>
            {tracker
              ? 'No observations yet'
              : 'Your timeline starts here'}
          </strong>

          <span>
            {tracker
              ? 'The first reading will appear after the backend completes a collection attempt.'
              : 'Start a tracker to build a chronological record of rolling one-hour ticket counts.'}
          </span>

          <div className="timeline-empty-note">
            <Info size={13} />

            Failed attempts are recorded separately and never shown as
            zero-ticket observations.
          </div>
        </div>
      )}

      {/* FOOTER */}

      {snapshots.length > 0 && (
        <div className="timeline-footer">
          <span>
            <Info size={13} />
            Each count covers an estimated rolling 60-minute window,
            not lifetime sales.
          </span>

          <span>Newest observations appear at the top.</span>
        </div>
      )}

      {/* ===================================================
          PAGINATION AND HOURLY COLOUR CSS
          =================================================== */}

      <style>{`

        /* =========================================
          HOURLY OBSERVATION COLOURS
        ========================================= */

        /*
          First recorded hour:
          Pure white background.
        */

        .timeline-panel .observation-table tbody tr.hour-band-white > td {
          background-color: #FFFFFF;
        }

        /*
          Next recorded hour:
          Subtle grey background.

          This is intentionally light enough to preserve
          the clean appearance of the table while making
          separate hourly groups easy to distinguish.
        */

        .timeline-panel .observation-table tbody tr.hour-band-muted > td {
          background-color: #F1F4F5;
        }

        /*
          Keep the same hourly colour when failure details
          are expanded beneath an observation.
        */

        .timeline-panel .observation-table tbody tr.failure-details-row.hour-band-white > td {
          background-color: #FFFFFF;
        }

        .timeline-panel .observation-table tbody tr.failure-details-row.hour-band-muted > td {
          background-color: #F1F4F5;
        }

        /* =========================================
          TIMELINE PAGINATION CONTAINER
        ========================================= */

        .timeline-pagination {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 14px 20px;
          border-top: 1px solid #edf0f1;
          flex-wrap: wrap;
          background: #fff;
        }

        .pagination-info {
          font-size: 11px;
          color: #718087;
          font-weight: 500;
        }

        .pagination-info strong {
          color: #202a31;
          font-weight: 700;
        }

        /* =========================================
          PAGINATION CONTROLS
        ========================================= */

        .pagination-controls {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
          flex-wrap: wrap;
        }

        .pagination-button,
        .pagination-page {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
          min-width: 30px;
          height: 30px;
          padding: 0 9px;
          border: 1px solid #e7ecee;
          border-radius: 6px;
          background: #fff;
          color: #718087;
          font-size: 10px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.18s ease;
        }

        /* Hover state */

        .pagination-button:hover:not(:disabled),
        .pagination-page:hover:not(.active) {
          border-color: #f0c2ad;
          background: #fff8f4;
          color: #d9552d;
        }

        /* Active page */

        .pagination-page.active {
          background: #fff1eb;
          border-color: #f0c2ad;
          color: #d9552d;
          font-weight: 800;
        }

        /* Disabled previous / next buttons */

        .pagination-button:disabled {
          background: #fafbfb;
          border-color: #edf0f1;
          color: #c2cacc;
          opacity: 1;
          cursor: not-allowed;
        }

        /* Ellipsis */

        .pagination-ellipsis {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 0 3px;
          color: #a5afb3;
          font-size: 11px;
          user-select: none;
        }

        /* Keyboard focus */

        .pagination-button:focus-visible,
        .pagination-page:focus-visible {
          outline: 2px solid #ef6a3c;
          outline-offset: 2px;
        }

        /* =========================================
          KEEP LAST PAGE HEIGHT CONSISTENT
        ========================================= */

        .observation-table .pagination-empty-row {
          height: 47px;
          visibility: hidden;
          pointer-events: none;
        }

        .observation-table .pagination-empty-row td {
          height: 47px;
          padding-top: 0;
          padding-bottom: 0;
          border: none;
        }

        /* =========================================
          RESPONSIVE PAGINATION
        ========================================= */

        @media (max-width: 600px) {
          .timeline-pagination {
            flex-direction: column;
            align-items: stretch;
            gap: 10px;
            padding: 13px 12px;
          }

          .pagination-info {
            text-align: center;
            font-size: 10px;
          }

          .pagination-controls {
            justify-content: center;
            gap: 5px;
          }

          .pagination-button,
          .pagination-page {
            min-width: 29px;
            height: 29px;
            padding: 0 8px;
            font-size: 10px;
          }
        }

      `}</style>

    </section>
  );
}
