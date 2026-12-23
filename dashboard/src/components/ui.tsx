/**
 * Shared pieces.
 *
 * Worklist is the important one. A list can be loading, failed, stale, empty
 * or full, and a supervisor must never mistake one for another: "No infant is
 * awaiting treatment" after a failed request is a clinical error, not a
 * display error. Every list goes through it, so no page can get this wrong.
 */

import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useSearchParams } from "react-router-dom";

import { ApiError } from "../api/client";
import type { Paginated, Severity } from "../api/types";
import { asCode, formatTime, words } from "../lib/format";

export function SeverityPill({ severity }: { severity: Severity }) {
  const tone =
    severity === "CRITICAL" ? "urgent" : severity === "HIGH" ? "warn" : "muted";
  return <span className={`pill ${tone}`}>{words(severity)}</span>;
}

const STATUS_TONES: Record<string, string> = {
  // Alert lifecycle. OPEN inside its deadline is work, not an emergency;
  // the row turns red only when the deadline is breached. ESCALATED means
  // the deadline already passed once.
  OPEN: "warn",
  ESCALATED: "urgent",
  ACKNOWLEDGED: "warn",
  RESOLVED: "ok",
  CANCELLED: "muted",
  // Results.
  POSITIVE: "urgent",
  NEGATIVE: "ok",
  INDETERMINATE: "warn",
  REJECTED: "muted",
  PENDING: "neutral",
  // Linkage.
  STARTED: "ok",
  REFUSED: "warn",
  UNREACHABLE: "warn",
  // Location verdicts.
  VERIFIED: "ok",
  OUT_OF_RANGE: "warn",
  LOW_ACCURACY: "muted",
  NO_FIX: "muted",
  NO_REFERENCE: "muted",
  // Appointments and generic states.
  SCHEDULED: "neutral",
  ATTENDED: "ok",
  MISSED: "warn",
  RESCHEDULED: "neutral",
  ACCEPTED: "ok",
  PARTIAL: "warn",
};

export function StatusPill({ value }: { value: string }) {
  return (
    <span className={`pill ${STATUS_TONES[value] ?? "muted"}`}>{words(value)}</span>
  );
}

export function ErrorBanner({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : "Something went wrong.";
  return (
    <div className="banner-error" role="alert">
      <span>{message}</span>
      {onRetry && <button className="secondary" onClick={onRetry}>Try again</button>}
    </div>
  );
}

/** A failed load, or a failed refresh of something already on screen. */
export function LoadProblem({
  query,
}: {
  query: Pick<UseQueryResult, "error" | "data" | "dataUpdatedAt" | "refetch">;
}) {
  if (!query.error) return null;
  const retry = () => void query.refetch();
  if (query.data === undefined) return <ErrorBanner error={query.error} onRetry={retry} />;
  return (
    <ErrorBanner
      error={new Error(
        `Not updated since ${formatTime(query.dataUpdatedAt)}. What you see may be out of date.`,
      )}
      onRetry={retry}
    />
  );
}

export function Loading({ rows = 5, what }: { rows?: number; what: string }) {
  return (
    <div className="skeleton" role="status">
      <span className="sr-only">Loading {what}…</span>
      {Array.from({ length: rows }, (_, i) => <i key={i} />)}
    </div>
  );
}

export function FieldError({ error, field }: { error: unknown; field: string }) {
  if (!(error instanceof ApiError)) return null;
  const messages = error.fieldErrors[field];
  if (!messages) return null;
  return <div className="field-error">{messages.join(" ")}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

// -- Lists --------------------------------------------------------------------

export const PAGE_SIZE = 50;

/** Page and search state for one list, and the query parameters they make. */
export function useListState(filters: Record<string, string> = {}) {
  const [page, setPage] = useState(0);
  const [search, setSearchTerm] = useState("");
  return {
    page,
    setPage,
    search,
    setSearch: (term: string) => {
      setSearchTerm(term);
      setPage(0);
    },
    params: {
      ...filters,
      limit: String(PAGE_SIZE),
      offset: page ? String(page * PAGE_SIZE) : undefined,
      search: search || undefined,
    },
  };
}

/**
 * Search by programme code.
 *
 * A search term becomes part of a web address, and web addresses are kept in
 * server logs. A term that cannot be a code may be a name, so it is never sent.
 */
export function CodeSearch({
  label,
  onSearch,
}: {
  label: string;
  onSearch: (term: string) => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const term = text.trim();
  const sent = asCode(term);
  const looksLikeName = term.length > 2 && !sent;
  const latest = useRef(onSearch);
  latest.current = onSearch;
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = setTimeout(() => latest.current(sent), 300);
    return () => clearTimeout(timer);
  }, [sent]);

  return (
    <div className="search">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="search"
        autoComplete="off"
        value={text}
        onChange={(event) => setText(event.target.value)}
        aria-describedby={looksLikeName ? `${id}-hint` : undefined}
      />
      {looksLikeName && (
        <span id={`${id}-hint`} className="subtle-text" role="status">
          Search uses codes, not names.
        </span>
      )}
    </div>
  );
}

export interface Column<T> {
  head: string;
  cell: (row: T) => ReactNode;
  /** A programme code: monospace, never broken across lines. */
  code?: boolean;
  /** A date or a time, kept on one line where there is room. */
  nowrap?: boolean;
  /** Buttons. On a phone these get the full width of the card. */
  action?: boolean;
}

export function DataTable<T extends { id: string }>({
  label,
  rows,
  columns,
  isUrgent,
}: {
  label: string;
  rows: T[];
  columns: Column<T>[];
  isUrgent?: (row: T) => boolean;
}) {
  // The roles are explicit because the phone layout changes the display of
  // these elements, and a browser then stops treating them as a table.
  return (
    <div className="table-wrap" role="region" aria-label={label} tabIndex={0}>
      <table className="data-table" role="table">
        <thead role="rowgroup">
          <tr role="row">
            {columns.map((c) => (
              <th key={c.head} role="columnheader" scope="col">{c.head}</th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <tr key={row.id} role="row" className={isUrgent?.(row) ? "row-urgent" : ""}>
              {columns.map((c) => (
                <td
                  key={c.head}
                  role="cell"
                  data-label={c.head}
                  className={[c.code && "code", c.nowrap && "nowrap", c.action && "action"].filter(Boolean).join(" ")}
                >
                  <div>{c.cell(row)}</div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Worklist<T extends { id: string }>({
  query,
  list,
  label,
  empty,
  ...table
}: {
  query: UseQueryResult<Paginated<T>>;
  list: ReturnType<typeof useListState>;
  label: string;
  empty: ReactNode;
  columns: Column<T>[];
  isUrgent?: (row: T) => boolean;
}) {
  const { data } = query;
  const { page, setPage, search } = list;
  const lastPage = data ? Math.max(0, Math.ceil(data.count / PAGE_SIZE) - 1) : page;

  // Work done on the last page can empty it.
  useEffect(() => {
    if (page > lastPage) setPage(lastPage);
  }, [page, lastPage, setPage]);

  if (!data) {
    return query.error ? <LoadProblem query={query} /> : <Loading what={label.toLowerCase()} />;
  }
  return (
    <>
      <LoadProblem query={query} />
      {data.results.length === 0 ? (
        <Empty>{search ? `No code matches “${search}”.` : empty}</Empty>
      ) : (
        <>
          <DataTable label={label} rows={data.results} {...table} />
          <nav className="pager" aria-label={`${label}, pages`}>
            <span>
              {page * PAGE_SIZE + 1}–{page * PAGE_SIZE + data.results.length} of{" "}
              {data.count.toLocaleString("en-NG")}
            </span>
            {lastPage > 0 && (
              <>
                <button className="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>
                  Previous
                </button>
                <button className="secondary" disabled={page >= lastPage} onClick={() => setPage(page + 1)}>
                  Next
                </button>
              </>
            )}
          </nav>
        </>
      )}
    </>
  );
}

// -- Tabs ---------------------------------------------------------------------

/** Tabs kept in the address, so Back, reload and a link all land correctly. */
export function useTab<K extends string>(tabs: readonly (readonly [K, string])[]) {
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const tab = tabs.find(([key]) => key === asked)?.[0] ?? tabs[0][0];
  return [tab, (key: K) => setParams({ tab: key })] as const;
}

export function Tabs<K extends string>({
  label,
  tabs,
  value,
  onChange,
  children,
}: {
  label: string;
  tabs: readonly (readonly [K, string])[];
  value: K;
  onChange: (key: K) => void;
  children: ReactNode;
}) {
  const strip = useRef<HTMLDivElement>(null);

  function move(event: KeyboardEvent) {
    const at = tabs.findIndex(([key]) => key === value);
    const to = {
      ArrowRight: (at + 1) % tabs.length,
      ArrowLeft: (at - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    onChange(tabs[to][0]);
    strip.current?.querySelectorAll("button")[to].focus();
  }

  return (
    <>
      <div className="tabs" role="tablist" aria-label={label} ref={strip} onKeyDown={move}>
        {tabs.map(([key, name]) => (
          <button
            key={key}
            id={`tab-${key}`}
            role="tab"
            aria-selected={value === key}
            aria-controls="tab-panel"
            tabIndex={value === key ? 0 : -1}
            onClick={() => onChange(key)}
          >
            {name}
          </button>
        ))}
      </div>
      <div id="tab-panel" role="tabpanel" aria-labelledby={`tab-${value}`}>{children}</div>
    </>
  );
}

// -- Dialogs and confirmations ------------------------------------------------

/**
 * The browser's own dialog element: it holds focus inside, closes on Escape
 * and returns focus to the button that opened it. A click outside does
 * nothing, because a slip of the mouse must not discard a half-written note.
 */
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement as HTMLElement | null;
    if (!dialog?.open) dialog?.showModal();
    return () => {
      dialog?.close();
      opener?.focus?.();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id={id}>{title}</h2>
      {children}
    </dialog>
  );
}

/** Says what was saved, once, for any mutation that carries meta.done. */
export function SavedNotice() {
  const client = useQueryClient();
  const [message, setMessage] = useState("");

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const stop = client.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success") return;
      const done = event.mutation.meta?.done;
      if (typeof done !== "string") return;
      setMessage(done);
      clearTimeout(timer);
      timer = setTimeout(() => setMessage(""), 6000);
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [client]);

  return <div className="notice" role="status">{message && <span>{message}</span>}</div>;
}
