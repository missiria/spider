import type { Graph, Page } from "./graph";
import { copyCell } from "@/lib/exportTable";

export const categories = {
  broken: "Broken URLs",
  server: "Server errors",
  missing: "Missing alt attribute",
  empty: "Empty alt text",
  blocked: "Access restricted",
  failed: "Fetch failures",
} as const;
export type Category = keyof typeof categories;
export type Finding = {
  kind: Category;
  url: string;
  source: string;
  detail: string;
  status: string;
  via: string;
  placement: string;
};

export function responseIssue(page: Page): Category | undefined {
  if ([401, 403, 429].includes(page.status)) return "blocked";
  if (page.status >= 500) return "server";
  if (page.status >= 400) return "broken";
  if (!page.status || page.error === "Could not read page") return "failed";
}

export function audit(g: Graph) {
  const findings: Finding[] = [];
  let checked = 0,
    html = 0,
    legacy = false;
  const inlinks = new Map<string, Graph["edges"]>();
  for (const edge of g.edges) {
    const list = inlinks.get(edge.dest) ?? [];
    list.push(edge);
    inlinks.set(edge.dest, list);
  }
  for (const page of g.pages.values()) {
    if (page.status === 200 && !page.error) {
      html++;
      if (!page.imageAudit) legacy = true;
      else {
        checked += page.imageAudit.checked;
        for (const img of page.imageAudit.findings) {
          findings.push({
            ...img,
            source: page.url,
            status: "",
            via: "",
            detail:
              img.kind === "missing"
                ? "No alt attribute"
                : "Review decorative use",
          });
        }
      }
    }
    const kind = responseIssue(page);
    if (!kind) continue;
    const sources = inlinks.get(page.url);
    const common = {
      kind,
      url: page.url,
      status: page.status ? String(page.status) : "No response",
    };
    if (!sources?.length)
      findings.push({
        ...common,
        source: "",
        detail: page.error || "No referring anchor found",
        via: "",
        placement: "",
      });
    else
      for (const edge of sources)
        findings.push({
          ...common,
          source: edge.from,
          detail: edge.anchor,
          placement: edge.placement,
          via: edge.to === page.url ? "" : edge.to,
        });
  }
  const counts = Object.fromEntries(
    (Object.keys(categories) as Category[]).map((kind) => [
      kind,
      new Set(findings.filter((f) => f.kind === kind).map((f) => f.url)).size,
    ]),
  ) as Record<Category, number>;
  return { findings, checked, html, legacy, counts };
}

export function csv(rows: Finding[]) {
  return [
    [
      "Issue",
      "Affected URL",
      "HTTP status",
      "Source page",
      "Anchor or detail",
      "Placement",
      "Redirected from",
    ],
    ...rows.map((f) => [
      categories[f.kind],
      f.url,
      f.status,
      f.source,
      f.detail,
      f.placement,
      f.via,
    ]),
  ]
    .map((row) =>
      row
        .map(
          (value) => '"' + copyCell(value, "text").replaceAll('"', '""') + '"',
        )
        .join(","),
    )
    .join("\r\n");
}
