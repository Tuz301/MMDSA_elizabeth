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
import { Icon } from "./icons";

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
      <Icon name="search" />
      <input
        type="search"
        autoComplete="off"
        aria-label={label}
        placeholder={label}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {looksLikeName && <p role="status">Search uses codes, not names.</p>}
    </div>
  );
}

/** One choice from a few, as chips. The choice is kept in the address. */
export function FilterChips<K extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly (readonly [K, string])[];
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <div className="filters" role="group" aria-label={label}>
      {options.map(([key, name]) => (
        <button key={key} aria-pressed={value === key} onClick={() => onChange(key)}>
          {name}
        </button>
      ))}
    </div>
  );
}

/** What a list shows for one record. Everything else is in its sheet. */
export interface RowView {
  title: ReactNode;
  /** One short line. */
  sub: ReactNode;
  tag?: ReactNode;
  urgent?: boolean;
}

export function ItemList<T extends { id: string }>({
  label,
  rows,
  row,
  onOpen,
}: {
  label: string;
  rows: T[];
  row: (item: T) => RowView;
  onOpen: (item: T) => void;
}) {
  return (
    <ul className="items" aria-label={label}>
      {rows.map((item) => {
        const { title, sub, tag, urgent } = row(item);
        return (
          <li key={item.id}>
            <button className={`item ${urgent ? "urgent" : ""}`} onClick={() => onOpen(item)}>
              <span className="item-text">
                <strong>{title}</strong>
                <span>{sub}</span>
              </span>
              {tag}
              <Icon name="next" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function Worklist<T extends { id: string }>({
  query,
  list,
  label,
  empty,
  ...items
}: {
  query: UseQueryResult<Paginated<T>>;
  list: ReturnType<typeof useListState>;
  label: string;
  empty: ReactNode;
  row: (item: T) => RowView;
  onOpen: (item: T) => void;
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
          <ItemList label={label} rows={data.results} {...items} />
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
  return [choice(params, "tab", tabs), (key: K) => setParams({ tab: key })] as const;
}

/** The filter chosen inside a tab, kept in the address beside it. */
export function useShown<K extends string>(options: readonly (readonly [K, string])[]) {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab");
  return [
    choice(params, "show", options),
    (key: K) => setParams({ ...(tab && { tab }), show: key }),
  ] as const;
}

function choice<K extends string>(
  params: URLSearchParams,
  name: string,
  options: readonly (readonly [K, string])[],
): K {
  const asked = params.get(name);
  return options.find(([key]) => key === asked)?.[0] ?? options[0][0];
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

/** How far down a finger drags a sheet before it closes. */
const DRAG_TO_CLOSE_PX = 110;

/**
 * A sheet: from the bottom on a phone, from the side on a computer.
 *
 * It is the browser's own dialog element, which holds focus inside, closes on
 * Escape and on the Android back gesture, and returns focus to the row that
 * opened it. A sheet with a form (keep) ignores a tap outside and a drag,
 * because a slip must not discard a half-written note.
 */
export function Sheet({
  title,
  onClose,
  keep = false,
  children,
}: {
  title: ReactNode;
  onClose: () => void;
  keep?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const start = useRef<number | null>(null);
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

  function moveTo(distance: number) {
    if (ref.current) ref.current.style.translate = distance > 0 ? `0 ${distance}px` : "";
  }

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (!keep && event.target === event.currentTarget) onClose();
      }}
    >
      <div className="sheet-body">
        <header
          onPointerDown={(event) => {
            if (keep || (event.target as Element).closest("button")) return;
            // Only where the sheet comes from the bottom.
            if (!window.matchMedia("(max-width: 800px)").matches) return;
            start.current = event.clientY;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (start.current !== null) moveTo(event.clientY - start.current);
          }}
          onPointerUp={(event) => {
            if (start.current === null) return;
            const distance = event.clientY - start.current;
            start.current = null;
            if (distance > DRAG_TO_CLOSE_PX) onClose();
            else moveTo(0);
          }}
          onPointerCancel={() => {
            start.current = null;
            moveTo(0);
          }}
        >
          {!keep && <i className="grip" aria-hidden="true" />}
          <h2 id={id}>{title}</h2>
          <button className="close" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

/** A form in a sheet. */
export function Modal(props: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  return <Sheet keep {...props} />;
}

/** On or off, at once. The label is the words beside it. */
export function Switch({
  label,
  on,
  onChange,
  disabled,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
    />
  );
}

/** Labelled facts. A fact with nothing to say is left out. */
export function Facts({ items }: { items: [label: string, value: ReactNode][] }) {
  return (
    <dl className="facts">
      {items
        .filter(([, value]) => value !== null && value !== undefined && value !== "" && value !== "—")
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

export interface Step {
  name: string;
  /** Set when the step is complete. */
  done?: ReactNode;
}

/** Progress along a fixed path, like a delivery. The first open step is next. */
export function Tracker({ steps }: { steps: Step[] }) {
  const next = steps.findIndex((step) => step.done === undefined);
  return (
    <ol className="tracker">
      {steps.map((step, i) => (
        <li
          key={step.name}
          className={step.done !== undefined ? "done" : i === next ? "next" : ""}
          aria-current={i === next ? "step" : undefined}
        >
          <i>{step.done !== undefined && <Icon name="check" size={18} />}</i>
          <strong>{step.name}</strong>
          <span>{step.done ?? (i === next ? "Next" : "")}</span>
        </li>
      ))}
    </ol>
  );
}

/** A share as a ring, with a mark at the target. The number stands beside it. */
export function Ring({ pct, target, warn }: { pct: number; target?: number; warn?: boolean }) {
  return (
    <svg className={`ring ${warn ? "warn" : ""}`} viewBox="0 0 44 44" aria-hidden="true">
      <circle cx="22" cy="22" r="18" pathLength="100" />
      <circle className="share" cx="22" cy="22" r="18" pathLength="100" strokeDasharray={`${pct} 100`} />
      {target !== undefined && (
        <line x1="22" x2="22" y1="0" y2="8" transform={`rotate(${target * 3.6} 22 22)`} />
      )}
    </svg>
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

  return (
    <div className="notice" role="status">
      {message && <span><Icon name="check" /> {message}</span>}
    </div>
  );
}
