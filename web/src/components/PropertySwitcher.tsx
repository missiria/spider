"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { errorMessage, getProperties } from "@/lib/api";
import {
  filterProperties,
  propertyHost,
  switchHref,
} from "@/lib/propertySwitch";
import type { PropertyRow } from "@/lib/types";

// one list per tab: switching properties remounts the page, not this cache
let cached: Promise<PropertyRow[]> | null = null;
function loadProperties(force = false): Promise<PropertyRow[]> {
  if (!cached || force) {
    const p = getProperties().then((r) => r.items);
    cached = p;
    p.catch(() => {
      if (cached === p) cached = null;
    });
  }
  return cached;
}

/** Test hook: forget the cached list. */
export function resetPropertyCache() {
  cached = null;
}

const DOT: Record<PropertyRow["status"], string> = {
  connected: "bg-success",
  pending: "bg-warning",
  revoked: "bg-danger",
  error: "bg-danger",
};

/**
 * Property switcher in the property header (MISS-0219): a button with the current property name
 * that opens a searchable list of the workspace's properties. Picking one opens the same report
 * for that property and keeps the date range (see switchHref).
 */
export function PropertySwitcher({
  id,
  name,
  size = "lg",
}: {
  id: number;
  name?: string;
  size?: "lg" | "sm";
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<PropertyRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const optionId = (i: number) => `${listId}-o${i}`;

  const fetchList = useCallback((force = false) => {
    setError(null);
    let alive = true;
    loadProperties(force).then(
      (rows) => alive && setItems(rows),
      (err) => alive && setError(errorMessage(err)),
    );
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => fetchList(), [fetchList]);

  const current = items?.find((p) => p.id === id);
  const label = name ?? current?.display_name ?? `Property #${id}`;
  const visible = items ? filterProperties(items, query) : [];

  const close = (focusButton = true) => {
    setOpen(false);
    setQuery("");
    if (focusButton) button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node))
        close(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // keep the highlighted row on the current property when the list opens, on the first match after typing.
  // Depends on "loaded", not on the items array: a background refetch hands back a new array, and
  // resetting then would throw away the row the user just moved to with the arrow keys.
  const loaded = items !== null;
  useEffect(() => {
    if (!open) return;
    const at = query
      ? 0
      : Math.max(
          0,
          visible.findIndex((p) => p.id === id),
        );
    setActive(at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query, loaded]);

  useEffect(() => {
    if (!open) return;
    document
      .getElementById(optionId(active))
      ?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, open]);

  const go = (p: PropertyRow) => {
    close(false);
    if (p.id === id) return;
    router.push(switchHref(p.id, pathname, window.location.search));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown" && visible.length) {
      e.preventDefault();
      setActive((i) => (i + 1) % visible.length);
    } else if (e.key === "ArrowUp" && visible.length) {
      e.preventDefault();
      setActive((i) => (i - 1 + visible.length) % visible.length);
    } else if (e.key === "Home" && visible.length) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End" && visible.length) {
      e.preventDefault();
      setActive(visible.length - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const p = visible[active];
      if (p) go(p);
    } else if (e.key === "Tab") {
      close(false);
    }
  };

  return (
    <div ref={root} className="relative min-w-0 max-w-full">
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Switch property. Current: ${label}`}
        onClick={() => (open ? close() : setOpen(true))}
        className={`relative -left-1.5 inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left hover:bg-surface-muted ${size === "lg" ? "text-2xl font-semibold tracking-tight" : "text-sm font-medium"} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary`}
      >
        <span className="truncate">{label}</span>
        <ChevronsUpDown
          className={`${size === "lg" ? "h-5 w-5" : "h-4 w-4"} shrink-0 text-muted`}
          aria-hidden
        />
      </button>
      {open && (
        <div
          className="absolute left-0 z-40 mt-1 w-[min(24rem,calc(100vw-1.5rem))] rounded-md border border-border bg-surface text-sm shadow-lg"
          onKeyDown={onKeyDown}
        >
          <label className="relative block border-b border-border">
            <span className="sr-only">Search properties</span>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <input
              ref={input}
              type="search"
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={
                visible[active] ? optionId(active) : undefined
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name or domain…"
              autoComplete="off"
              className="w-full rounded-t-md bg-transparent py-2.5 pl-9 pr-3 text-base outline-none sm:text-sm"
            />
          </label>
          {error ? (
            <div className="p-3 text-danger" role="alert">
              Could not load your properties. {error}{" "}
              <button
                type="button"
                onClick={() => fetchList(true)}
                className="text-primary hover:underline"
              >
                Retry
              </button>
            </div>
          ) : !items ? (
            <div className="p-3 text-muted" role="status">
              Loading properties…
            </div>
          ) : visible.length === 0 ? (
            <div className="p-3 text-muted" role="status">
              {items.length === 0
                ? "No property in this workspace yet."
                : `No property matches “${query.trim()}”.`}
            </div>
          ) : (
            <ul
              id={listId}
              role="listbox"
              aria-label="Properties"
              className="max-h-80 overflow-auto p-1"
            >
              {visible.map((p, i) => {
                const selected = p.id === id;
                return (
                  <li
                    key={p.id}
                    id={optionId(i)}
                    role="option"
                    aria-selected={selected}
                  >
                    <Link
                      href={switchHref(p.id, pathname, window.location.search)}
                      tabIndex={-1}
                      onMouseEnter={() => setActive(i)}
                      onClick={(e) => {
                        if (
                          e.metaKey ||
                          e.ctrlKey ||
                          e.shiftKey ||
                          e.button !== 0
                        )
                          return;
                        e.preventDefault();
                        go(p);
                      }}
                      className={`flex min-h-11 items-center gap-2 rounded px-2 py-1.5 ${i === active ? "bg-surface-muted" : ""}`}
                    >
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${DOT[p.status]}`}
                        title={p.status}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block truncate ${selected ? "font-semibold" : ""}`}
                        >
                          {p.display_name}
                        </span>
                        <span className="block truncate font-mono text-xs text-muted">
                          {propertyHost(p.site_url)}
                        </span>
                      </span>
                      {selected && (
                        <Check
                          className="h-4 w-4 shrink-0 text-primary"
                          aria-label="Current property"
                        />
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
