"use client";

import { useId, useState } from "react";
import { formatInt } from "@/lib/format";

/** The numbers behind a chart, for screen readers and anyone who wants exact values (MISS-0092). */
export function ChartDataTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: { key: string; name: string }[];
  rows: ({ date: string } & Record<string, unknown>)[];
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="mt-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="rounded-md border border-border bg-surface px-2 py-1 text-xs hover:text-primary"
      >
        {open ? "Hide data table" : "Show data table"}
      </button>
      <div
        id={id}
        hidden={!open}
        role="region"
        aria-label={caption}
        tabIndex={0}
        className="mt-2 max-h-72 overflow-auto rounded-md border border-border"
      >
        {open && (
          <table className="w-full text-sm">
            <caption className="sr-only">{caption}</caption>
            <thead className="sticky top-0 bg-surface-muted text-xs">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  Date
                </th>
                {columns.map((c) => (
                  <th
                    key={c.key}
                    scope="col"
                    className="px-3 py-2 text-right font-medium"
                  >
                    {c.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.date} className="border-t border-border">
                  <th
                    scope="row"
                    className="whitespace-nowrap px-3 py-1.5 text-left font-normal"
                  >
                    {r.date}
                  </th>
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className="px-3 py-1.5 text-right tabular-nums"
                    >
                      {formatInt(r[c.key] as number | null | undefined)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
