import { useId } from "react";
import { Funnel, Graph, measure, path, Visit } from "./graph";
import { control } from "./Diagram";

export function Funnels({
  g,
  f,
  set,
  visits,
  saved,
  save,
}: {
  g: Graph;
  f: Funnel;
  set: (f: Funnel) => void;
  visits: Visit[];
  saved: Funnel[];
  save: (list: Funnel[]) => void;
}) {
  const { counts, paths } = measure(visits, f);
  const urls = g.urls.filter((u) => URL.canParse(u));
  // One shared suggestion list instead of a full <option> list per picker:
  // large properties have thousands of URLs and up to 31 pickers.
  const listId = useId();
  function choose(label: string, url: string, change: (v: string) => void) {
    return (
      <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium text-muted">
        {label}
        <input
          type="search"
          list={listId}
          placeholder="Search a page URL"
          className={control + " w-full min-w-0 truncate text-foreground"}
          value={url}
          onChange={(e) => change(e.target.value.trim())}
        />
      </label>
    );
  }
  function list(key: "steps" | "entries") {
    const values = f[key],
      name = key === "entries" ? "Entry" : "Step";
    return (
      <div className="grid min-w-0 content-start gap-2">
        {values.map((v, i) => (
          <div key={i} className="flex min-w-0 items-end gap-1">
            {choose(name + " " + (i + 1), v, (u) =>
              set({ ...f, [key]: values.map((s, j) => (i === j ? u : s)) }),
            )}
            {(i > 0 || key === "steps") && (
              <button
                className={control}
                aria-label={"Remove " + name + " " + (i + 1)}
                onClick={() =>
                  set({ ...f, [key]: values.filter((_, j) => j !== i) })
                }
              >
                ×
              </button>
            )}
          </div>
        ))}
        <button
          className={control + " self-start"}
          disabled={values.length >= (key === "entries" ? 20 : 10)}
          onClick={() => set({ ...f, [key]: [...values, ""] })}
        >
          + {key === "steps" ? "Add intermediate step" : "Add entry"}
        </button>
      </div>
    );
  }
  const known = new Set(urls);
  const valid =
    known.has(f.goal) &&
    f.entries.every((u) => known.has(u)) &&
    f.steps.every((u) => known.has(u));
  const others = saved.filter((item) => item.name !== f.name);
  return (
    <div className="grid gap-4">
      <datalist id={listId}>
        {urls.map((u) => (
          <option key={u} value={u}>
            {path(u)}
          </option>
        ))}
      </datalist>
      <div className="flex flex-wrap gap-2">
        {saved.map((item) => (
          <button key={item.name} className={control} onClick={() => set(item)}>
            {item.name}
          </button>
        ))}
        <input
          aria-label="Funnel name"
          maxLength={80}
          className={control}
          value={f.name}
          onChange={(e) => set({ ...f, name: e.target.value })}
        />
        <button
          disabled={!valid || !f.name.trim() || others.length >= 20}
          className={control + " text-primary"}
          onClick={() => save([...others, f])}
        >
          Save funnel
        </button>
        {others.length < saved.length && (
          <button
            className={control + " text-danger"}
            onClick={() => save(others)}
          >
            Delete saved funnel
          </button>
        )}
      </div>
      <div className="grid items-start gap-4 md:grid-cols-3">
        {list("entries")}
        {list("steps")}
        <div className="grid min-w-0 gap-2">
          {choose("Goal page", f.goal, (goal) => set({ ...f, goal }))}
          <label className="grid gap-1 text-xs text-muted">
            Completion event
            <select
              className={control + " text-foreground"}
              value={f.event}
              onChange={(e) => set({ ...f, event: e.target.value })}
            >
              <option value="page_view">Page visit only</option>
              <option value="trial_request">Trial request</option>
              <option value="begin_checkout">Checkout started</option>
              <option value="purchase">Confirmed order</option>
            </select>
          </label>
        </div>
      </div>
      {!valid ? (
        <p className="text-sm text-muted">
          Select an entry and goal to find the shortest route. Add steps to
          require them in order.
        </p>
      ) : (
        <>
          <h3 className="font-semibold">Shortest paths</h3>
          {f.entries.map((entry, i) => {
            const route = g.route([entry, ...f.steps, f.goal]);
            return (
              <div
                key={i}
                className="flex flex-wrap items-center gap-2 text-sm"
              >
                {route.path.map((u, j) => (
                  <span className="contents" key={j}>
                    {j > 0 && "→"}
                    <span className="max-w-full break-all rounded-lg bg-primary-soft px-3 py-2 text-primary">
                      {path(u)}
                    </span>
                  </span>
                ))}
                {route.missing ? (
                  <span className="text-danger">
                    No verified route to {path(route.missing[1])}
                  </span>
                ) : (
                  <span>
                    {route.path.length - 1}{" "}
                    {route.path.length === 2 ? "click" : "clicks"}
                  </span>
                )}
              </div>
            );
          })}
          {!!visits.length && (
            <>
              <h3 className="font-semibold">
                Measured funnel · {counts[0]} qualifying sessions of{" "}
                {visits.length}
              </h3>
              {[
                "Entry",
                ...f.steps.map(path),
                path(f.goal) + " · " + f.event,
              ].map((label, i) => {
                const n = counts[i],
                  base = i ? counts[i - 1] : visits.length;
                return (
                  <div className="grid gap-1 text-sm" key={i}>
                    <div className="flex flex-wrap justify-between gap-2">
                      <span>{label}</span>
                      <span>
                        {n} / {base} sessions ·{" "}
                        {base ? ((100 * n) / base).toFixed(1) + "%" : "—"}
                        {i > 0 ? " · " + (base - n) + " dropped" : ""}
                      </span>
                    </div>
                    <svg width="100%" height="12">
                      <rect width="100%" height="12" fill="#e2e8f0" rx="5" />
                      <rect
                        width={(100 * n) / visits.length + "%"}
                        height="12"
                        fill="#0d9488"
                        rx="5"
                      />
                    </svg>
                  </div>
                );
              })}
              {[...paths].map(([trail, n]) => (
                <p key={trail} className="break-all text-sm">
                  {n} × {trail}
                </p>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
