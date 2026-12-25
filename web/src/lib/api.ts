import axios, { AxiosError } from "axios";
import type { PageSize } from "./pagination";
import { announceSignOut, announceSwitch } from "./authSync";
import { clearStoredFilters } from "./persistedFilter";
import { pollScan } from "./scanResults";
import type {
  AuthResponse,
  BrowserAccount,
  FleetOverview,
  GoogleConnectionState,
  GoogleProperty,
  FleetSeries,
  AlertEventRow,
  AlertRuleRow,
  Brand,
  IndexingFleet,
  IndexingImportResult,
  IndexingLiveCheck,
  IndexingReasonDetail,
  IndexingScopeRef,
  IndexingUrlDetail,
  IndexingUrlList,
  LogoMeta,
  PropertyIndexing,
  ReportData,
  KeyFilters,
  Opportunity,
  ReportDelivery,
  ReportSchedule,
  ReportTemplate,
  WebhookDelivery,
  WebhookRow,
  OpportunityDetail,
  OpportunityList,
  ScanAssignmentResult,
  ScanJob,
  PropertyDetail,
  RuleConfig,
  SavedView,
  ViewScope,
  PropertyListResponse,
  PropertyRow,
  Settings,
  Transfer,
  TransferEvent,
  TransferPreview,
  PropertyTransferState,
  User,
} from "./types";

/**
 * Login goes through the Next route /auth/session, which calls the API server-side and
 * stores the JWT in an httpOnly cookie. The token never reaches browser JavaScript.
 */
export async function startSession(
  email: string,
  password: string,
): Promise<AuthResponse["user"]> {
  const res = await fetch("/auth/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    message?: string;
    user?: AuthResponse["user"];
  };
  if (!res.ok) throw new Error(data.message ?? "Login failed");
  // a new login starts from default list filters, whoever used this browser before (MISS-0189)
  clearStoredFilters();
  return data.user as AuthResponse["user"];
}

/** Public account actions, proxied by /auth/account/* (see that route). */
async function accountAction<T = void>(
  action: "register" | "verify-email" | "forgot-password" | "reset-password",
  body: Record<string, string>,
): Promise<T> {
  const res = await fetch(`/auth/account/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.ok) {
    return (
      res.status === 204 ? undefined : await res.json().catch(() => undefined)
    ) as T;
  }
  const data = (await res.json().catch(() => ({}))) as {
    message?: string | string[];
  };
  const msg = Array.isArray(data.message)
    ? data.message.join(", ")
    : data.message;
  throw new Error(
    res.status === 429
      ? "Too many attempts. Wait a minute and try again."
      : (msg ?? "Something went wrong"),
  );
}

export const registerAccount = (body: {
  name: string;
  email: string;
  password: string;
  company?: string;
  /** MISS-0204: an accept-transfer path the confirmation link brings the user back to */
  next?: string;
}) => accountAction("register", body);
export const verifyEmail = (token: string, password: string) =>
  accountAction<{ status: "pending" | "approved" } | undefined>(
    "verify-email",
    { token, password },
  );
export const requestPasswordReset = (email: string) =>
  accountAction("forgot-password", { email });
export const resetPassword = (token: string, password: string) =>
  accountAction("reset-password", { token, password });

/**
 * Signs the active account out of this browser. Resolves to `true` when another account of
 * this browser took over (MISS-0206): the caller then reloads the app instead of /login.
 * `expired` = the session died on its own (401): the account stays listed, nobody takes over.
 */
export async function endSession(
  opts: { expired?: boolean } = {},
): Promise<boolean> {
  // list filters are remembered for the login session only (MISS-0189)
  clearStoredFilters();
  const res = await fetch(`/auth/session${opts.expired ? "?expired=1" : ""}`, {
    method: "DELETE",
  }).catch(() => null);
  let takenOver = false;
  try {
    const data = (await res?.json()) as { next?: boolean } | undefined;
    takenOver = data?.next === true;
  } catch {
    takenOver = false;
  }
  // other tabs leave the app now rather than at their next poll (MISS-0199)
  announceSignOut();
  return takenOver;
}

// ---- account switcher (MISS-0206) -----------------------------------------

/** Accounts signed in on this browser. Tokens stay in httpOnly cookies. */
export async function listAccounts(): Promise<BrowserAccount[]> {
  const res = await fetch("/auth/accounts", { cache: "no-store" });
  if (!res.ok) throw new Error("Could not load accounts");
  const data = (await res.json()) as { accounts?: BrowserAccount[] };
  return data.accounts ?? [];
}

/** Thrown by switchAccount when the target account needs its password again. */
export class AccountExpiredError extends Error {}

/**
 * Makes another signed-in account the active one. The caller must then do a full page load:
 * nothing of the previous account may stay in memory.
 */
export async function switchAccount(id: number): Promise<void> {
  const res = await fetch("/auth/accounts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as {
      message?: string;
      code?: string;
    };
    if (data.code === "expired") throw new AccountExpiredError(data.message);
    throw new Error(data.message ?? "Could not switch account");
  }
  clearStoredFilters();
  announceSwitch();
}

/** Removes an account that is not the active one from this browser. */
export async function forgetAccount(id: number): Promise<void> {
  const res = await fetch(`/auth/accounts?id=${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Could not remove the account");
}

export async function endAllSessions(): Promise<void> {
  clearStoredFilters();
  await fetch("/auth/accounts", { method: "DELETE" }).catch(() => undefined);
  announceSignOut();
}

/**
 * Where the app reopens after a switch: the same module when it is a top-level one, else
 * Overview. Never a detail page: its id belongs to the previous account's workspace.
 */
export function landingAfterSwitch(pathname: string): string {
  const section = `/${pathname.split("/")[1] ?? ""}`;
  return SWITCH_LANDINGS.includes(section) ? section : "/";
}

const SWITCH_LANDINGS = [
  "/properties",
  "/opportunities",
  "/indexing",
  "/reports",
  "/transfers",
  "/settings",
];

export const AUTH_PAGES = [
  "/login",
  "/register",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
  // handles its own signed-out state (MISS-0204)
  "/transfers/accept",
];

// Same-origin: next.config rewrites /api/* to the NestJS API.
export const api = axios.create({ baseURL: "/api", timeout: 30_000 });

api.interceptors.response.use(
  (res) => res,
  (error: AxiosError) => {
    if (error.response?.status === 401 && typeof window !== "undefined") {
      if (!AUTH_PAGES.some((p) => window.location.pathname.startsWith(p))) {
        // the account stays in the switcher as expired; no other account takes over silently
        void endSession({ expired: true }).then(() => {
          window.location.href = "/login";
        });
      }
    }
    return Promise.reject(error);
  },
);

/** The machine-readable reason of a refused transfer call (MISS-0204), if any. */
export function errorCode(err: unknown): string | null {
  if (!axios.isAxiosError(err)) return null;
  const code = (err.response?.data as { code?: unknown } | undefined)?.code;
  return typeof code === "string" ? code : null;
}

export function errorStatus(err: unknown): number | null {
  return axios.isAxiosError(err) ? (err.response?.status ?? null) : null;
}

export function errorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as
      { message?: string | string[] } | undefined;
    const msg = data?.message;
    if (Array.isArray(msg)) return msg.join(", ");
    if (typeof msg === "string") return msg;
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

export interface PeriodParams {
  start?: string;
  end?: string;
  days?: number;
}

export const getOverview = (p: PeriodParams) =>
  api.get<FleetOverview>("/overview", { params: p }).then((r) => r.data);

export const getSeries = (p: PeriodParams) =>
  api.get<FleetSeries>("/overview/series", { params: p }).then((r) => r.data);

export const getProperties = () =>
  api.get<PropertyListResponse>("/properties").then((r) => r.data);

export const createProperty = (siteUrl: string) =>
  api
    .post<{ property: PropertyRow; serviceAccountEmail: string }>(
      "/properties",
      { siteUrl },
    )
    .then((r) => r.data);

export const getProperty = (
  id: number,
  p: PeriodParams,
  filters: KeyFilters = {},
) =>
  api
    .get<PropertyDetail>(`/properties/${id}`, {
      params: { ...p, ...compact(filters) },
    })
    .then((r) => r.data);

function compact<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined && v !== ""),
  ) as Partial<T>;
}

export const listViews = (scope: ViewScope, propertyId?: number) =>
  api
    .get<{ items: SavedView[] }>("/views", {
      params: { scope, property_id: propertyId },
    })
    .then((r) => r.data);

export const createView = (body: {
  scope: ViewScope;
  property_id?: number;
  name: string;
  config: Record<string, unknown>;
}) => api.post<SavedView>("/views", body).then((r) => r.data);

export const updateView = (
  id: number,
  body: { name?: string; config?: Record<string, unknown> },
) => api.patch<SavedView>(`/views/${id}`, body).then((r) => r.data);

export const deleteView = (id: number) => api.delete(`/views/${id}`);

export const checkProperty = (id: number) =>
  api
    .post<{ property: PropertyRow; justConnected: boolean }>(
      `/properties/${id}/check`,
    )
    .then((r) => r.data);

export const resyncProperty = (id: number, kind?: "backfill") =>
  api
    .post<{ started: boolean; kind?: string; reason?: string }>(
      `/properties/${id}/sync`,
      null,
      { params: kind ? { kind } : undefined },
    )
    .then((r) => r.data);

export const deleteProperty = (id: number) => api.delete(`/properties/${id}`);

export const getMe = () => api.get<User>("/auth/me").then((r) => r.data);

export const updateMe = (body: {
  name?: string;
  email?: string;
  weekly_opportunities_email?: boolean;
}) => api.patch<User>("/auth/me", body).then((r) => r.data);

export const getSettings = () =>
  api.get<Settings>("/settings").then((r) => r.data);

export interface OpportunityFilter {
  status?: string;
  property_id?: number;
  rule?: string;
  priority?: string;
  subject?: string;
  assignee_id?: number;
}

/** One page of the list (MISS-0197); without `paging` the API returns every row. */
export const listOpportunities = (
  f: OpportunityFilter,
  paging?: { page: number; page_size: number },
) =>
  api
    .get<OpportunityList>("/opportunities", {
      params: { ...compact(f), ...paging },
    })
    .then((r) => r.data);

export const getOpportunity = (id: number) =>
  api.get<OpportunityDetail>(`/opportunities/${id}`).then((r) => r.data);

export const updateOpportunity = (
  id: number,
  body: {
    status?: Opportunity["status"];
    priority?: Opportunity["priority"];
    assignee_id?: number | null;
    due_date?: string | null;
    /** MISS-0207: only while the status is (or becomes) monitoring */
    remeasure_at?: string;
    note?: string;
  },
) =>
  api
    .patch<OpportunityDetail>(`/opportunities/${id}`, body)
    .then((r) => r.data);

/** MISS-0207: run the re-measure of a monitored opportunity now (same computation as the daily job). */
export const remeasureOpportunity = (id: number) =>
  api
    .post<{ applied: boolean; opportunity: OpportunityDetail }>(
      `/opportunities/${id}/remeasure`,
    )
    .then((r) => r.data);

/** Usage trace for "Copy AI prompt" (MISS-0190): one history line, no response body. */
export const logPromptCopied = (
  id: number,
  body: { variant: "explain" | "ticket" | "brief"; lang: "en" | "fr" },
) =>
  api
    .post<void>(`/opportunities/${id}/prompt-copied`, body)
    .then(() => undefined);

/** MISS-0203: manual scan in the background, polled to the end (no proxy timeout). */
export const startScan = () =>
  api.post<ScanJob>("/opportunities/scan/start").then((r) => r.data);
export const getScanJob = (scanId: string) =>
  api
    .get<ScanJob>(`/opportunities/scan/${encodeURIComponent(scanId)}`)
    .then((r) => r.data);
export const runScan = () => pollScan(startScan, getScanJob);

/** MISS-0203: assign the groups chosen in the post-scan modal; never reruns the scan. */
export const assignScanResults = (
  scanId: string,
  groups: { assignee_id: number; ids: number[] }[],
) =>
  api
    .post<ScanAssignmentResult>(
      `/opportunities/scan/${encodeURIComponent(scanId)}/assign`,
      { groups },
    )
    .then((r) => r.data);

export const getRules = () =>
  api.get<RuleConfig>("/opportunities/rules").then((r) => r.data);
export const putRules = (body: Partial<RuleConfig>) =>
  api.put<RuleConfig>("/opportunities/rules", body).then((r) => r.data);

export const listUsers = () =>
  api
    .get<{ items: User[]; presence_timeout_ms?: number }>("/users")
    .then((r) => r.data);

export const inviteUser = (body: {
  email: string;
  name: string;
  role?: "admin" | "member";
}) =>
  api
    .post<{ user: User; temporary_password: string }>("/users", body)
    .then((r) => r.data);

export const deactivateUser = (id: number) => api.delete(`/users/${id}`);

export const revokeUserSessions = (id: number) =>
  api.post(`/users/${id}/revoke-sessions`);

export interface PendingSignup {
  id: number;
  email: string;
  avatar_hash?: string;
  name: string;
  company: string | null;
  created_at: string;
}
export const listSignups = () =>
  api.get<{ items: PendingSignup[] }>("/signups").then((r) => r.data.items);
export const approveSignup = (id: number) => api.post(`/signups/${id}/approve`);
export const rejectSignup = (id: number) => api.post(`/signups/${id}/reject`);

export const revokeMySessions = () => api.post("/auth/revoke-sessions");

// ---- super admin (/x-dashboard, MISS-0124) ---------------------------------

export interface AdminOverview {
  users: number;
  active: number;
  pending: number;
  workspaces: number;
  properties: number;
}
export interface AdminAccount {
  id: number;
  email: string;
  avatar_hash?: string;
  name: string;
  company: string | null;
  role: "admin" | "member";
  /** admin of the operator workspace: no preview, no password change */
  super_admin: boolean;
  is_active: boolean;
  approval_status: "approved" | "pending" | "rejected";
  created_at: string;
  workspace_id: number | null;
  workspace_slug: string | null;
  workspace_name: string | null;
}
export interface AdminWorkspace {
  id: number;
  slug: string;
  name: string;
  created_at: string;
  members: number;
  properties: number;
}
export interface AdminSmtp {
  configured: boolean;
  host: string | null;
  port: number;
  secure: boolean;
  starttls: boolean;
  authenticated: boolean;
  from: string | null;
  from_name: string;
}
export const getAdminOverview = () =>
  api.get<AdminOverview>("/admin/overview").then((r) => r.data);
export const listAdminAccounts = () =>
  api
    .get<{ items: AdminAccount[] }>("/admin/accounts")
    .then((r) => r.data.items);
export const setAccountActive = (id: number, active: boolean) =>
  api.post(`/admin/accounts/${id}/${active ? "reactivate" : "deactivate"}`);
export const setAccountPassword = (id: number, password: string) =>
  api.post(`/admin/accounts/${id}/password`, { password });

/**
 * Opens a client account read-only (MITP-1070). Like a switch of account, the caller must do
 * a full page load afterwards.
 */
export async function startPreview(id: number): Promise<void> {
  const res = await fetch("/auth/preview", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(data.message ?? "Could not open the preview");
  }
  clearStoredFilters();
  announceSwitch();
}

export async function exitPreview(): Promise<void> {
  const res = await fetch("/auth/preview", { method: "DELETE" });
  // 404: another tab already left the preview
  if (!res.ok && res.status !== 404) {
    throw new Error("Could not leave the preview");
  }
  clearStoredFilters();
  announceSwitch();
}

export const listAdminWorkspaces = () =>
  api
    .get<{ items: AdminWorkspace[] }>("/admin/workspaces")
    .then((r) => r.data.items);
export const getAdminSmtp = () =>
  api.get<AdminSmtp>("/admin/smtp").then((r) => r.data);
export const sendSmtpTest = () =>
  api
    .post<{ sent: boolean; to: string; error?: string }>("/admin/smtp/test")
    .then((r) => r.data);
export const isSuperAdmin = () =>
  api.get("/admin/whoami").then(
    () => true,
    () => false,
  );

export interface SyncHealth {
  properties: {
    total: number;
    connected: number;
    pending: number;
    revoked: number;
    error: number;
    with_errors: {
      id: number;
      site_url: string;
      status: string;
      last_error: string;
    }[];
    stale: { id: number; site_url: string; last_sync_at: string | null }[];
    partial: {
      id: number;
      site_url: string;
      last_sync_at: string | null;
      coverage: import("./types").PropertyCoverage | null;
    }[];
  };
  failed_runs: {
    id: number;
    property_id: number;
    kind: string;
    started_at: string;
    error: string | null;
  }[];
  partial_runs: {
    id: number;
    property_id: number;
    kind: string;
    started_at: string;
    error: string | null;
  }[];
  mock: boolean;
  ok: boolean;
  complete: boolean;
}

export const getSyncHealth = () =>
  api.get<SyncHealth>("/settings/health").then((r) => r.data);

// ---- reports -------------------------------------------------------------
export const listReports = () =>
  api
    .get<{ items: ReportTemplate[]; mail_configured: boolean }>("/reports")
    .then((r) => r.data);
export const createReport = (body: {
  name: string;
  scope: "fleet" | "property";
  property_id?: number;
  config: Record<string, unknown>;
}) => api.post<ReportTemplate>("/reports", body).then((r) => r.data);
export const updateReport = (
  id: number,
  body: { name?: string; config?: Record<string, unknown> },
) => api.patch<ReportTemplate>(`/reports/${id}`, body).then((r) => r.data);
export const deleteReport = (id: number) => api.delete(`/reports/${id}`);
export const getReportData = (id: number) =>
  api.get<ReportData>(`/reports/${id}/data`).then((r) => r.data);
export const reportExportUrl = (
  id: number,
  kind: "csv" | "pdf",
  section?: string,
) =>
  `/api/reports/${id}/export.${kind}${kind === "csv" && section ? `?section=${encodeURIComponent(section)}` : ""}`;
/**
 * Property page exports (MISS-0171): the table's CSV (all rows) or the branded PDF for the period
 * and filters on screen, without a saved report.
 */
export const propertyExportUrl = (
  id: number,
  kind: "csv" | "pdf",
  section: PropertyExportSection,
  query: Record<string, string | number | undefined>,
) => {
  const params = new URLSearchParams({ section });
  for (const [k, v] of Object.entries(query))
    if (v !== undefined && v !== "") params.set(k, String(v));
  return `/api/reports/property/${id}/export.${kind}?${params.toString()}`;
};
export type PropertyExportSection =
  | "pages"
  | "queries"
  | "countries"
  | "devices"
  | "search_appearance"
  | "indexing";
export const createSchedule = (
  reportId: number,
  body: {
    frequency: "weekly" | "monthly";
    day?: number;
    hour?: number;
    recipients: string;
  },
) =>
  api
    .post<ReportSchedule>(`/reports/${reportId}/schedules`, body)
    .then((r) => r.data);
export const updateSchedule = (
  id: number,
  body: Partial<{
    frequency: "weekly" | "monthly";
    day: number;
    hour: number;
    recipients: string;
    enabled: boolean;
  }>,
) =>
  api
    .patch<ReportSchedule>(`/reports/schedules/${id}`, body)
    .then((r) => r.data);
export const deleteSchedule = (id: number) =>
  api.delete(`/reports/schedules/${id}`);
export const scheduleDeliveries = (id: number) =>
  api
    .get<{ items: ReportDelivery[] }>(`/reports/schedules/${id}/deliveries`)
    .then((r) => r.data);
export const sendScheduleNow = (id: number) =>
  api
    .post<{ outcome: string; schedule: ReportSchedule }>(
      `/reports/schedules/${id}/send`,
    )
    .then((r) => r.data);

// ---- integrations --------------------------------------------------------
export const listWebhooks = () =>
  api.get<{ items: WebhookRow[] }>("/webhooks").then((r) => r.data);
export const createWebhook = (body: {
  name: string;
  url: string;
  events: string[];
}) =>
  api
    .post<WebhookRow & { secret: string }>("/webhooks", body)
    .then((r) => r.data);
export const updateWebhook = (
  id: number,
  body: Partial<{
    name: string;
    url: string;
    events: string[];
    enabled: boolean;
  }>,
) => api.patch<WebhookRow>(`/webhooks/${id}`, body).then((r) => r.data);
export const deleteWebhook = (id: number) => api.delete(`/webhooks/${id}`);
export const testWebhook = (id: number) =>
  api.post<WebhookDelivery>(`/webhooks/${id}/test`).then((r) => r.data);
export const webhookDeliveries = (id: number) =>
  api
    .get<{ items: WebhookDelivery[] }>(`/webhooks/${id}/deliveries`)
    .then((r) => r.data);
export const listAlerts = () =>
  api
    .get<{
      items: AlertRuleRow[];
      recent: AlertEventRow[];
      mail_configured: boolean;
    }>("/alerts")
    .then((r) => r.data);
export const createAlert = (body: {
  name: string;
  channel: "email" | "webhook";
  target: string | number;
  config: Partial<AlertRuleRow["config"]>;
}) => api.post<AlertRuleRow>("/alerts", body).then((r) => r.data);
export const updateAlert = (
  id: number,
  body: Partial<{
    name: string;
    enabled: boolean;
    target: string | number;
    config: Partial<AlertRuleRow["config"]>;
  }>,
) => api.patch<AlertRuleRow>(`/alerts/${id}`, body).then((r) => r.data);
export const deleteAlert = (id: number) => api.delete(`/alerts/${id}`);
export const evaluateAlerts = () =>
  api
    .post<{ rules: number; sent: number; skipped: number; failed: number }>(
      "/alerts/evaluate",
    )
    .then((r) => r.data);
export const putBrand = (body: Brand) =>
  api.put<Brand>("/settings/brand", body).then((r) => r.data);
/** Raw image body; the API checks the type from the bytes. */
export const putBrandLogo = (file: Blob) =>
  api
    .put<LogoMeta>("/settings/brand/logo", file, {
      headers: { "Content-Type": file.type },
    })
    .then((r) => r.data);
export const deleteBrandLogo = () => api.delete("/settings/brand/logo");
export const brandLogoUrl = (version: string | number) =>
  `/api/settings/brand/logo?v=${encodeURIComponent(String(version))}`;
export const processWebhooks = () =>
  api
    .post<{ attempted: number; ok: number; failed: number }>(
      "/webhooks/process",
    )
    .then((r) => r.data);

// ---- Page indexing (MITP-0833) ---------------------------------------------

const scopeParams = (s?: IndexingScopeRef) =>
  s
    ? { scope: s.scope, ...(s.scope_detail ? { sitemap: s.scope_detail } : {}) }
    : {};

export const getIndexingFleet = () =>
  api.get<IndexingFleet>("/indexing/overview").then((r) => r.data);
export const getPropertyIndexing = (id: number, scope?: IndexingScopeRef) =>
  api
    .get<PropertyIndexing>(`/properties/${id}/indexing`, {
      params: scopeParams(scope),
    })
    .then((r) => r.data);
export const getIndexingReason = (
  id: number,
  hash: string,
  scope?: IndexingScopeRef,
) =>
  api
    .get<IndexingReasonDetail>(`/properties/${id}/indexing/reasons/${hash}`, {
      params: scopeParams(scope),
    })
    .then((r) => r.data);
/** Raw ZIP/CSV body, as exported by Search Console ("Export" → "Download CSV"). */
export const uploadIndexingExport = (id: number, file: File) =>
  api
    .post<IndexingImportResult>(`/properties/${id}/indexing/imports`, file, {
      params: { filename: file.name },
      headers: { "Content-Type": "application/octet-stream" },
      timeout: 120_000,
    })
    .then((r) => r.data);
export const deleteIndexingImport = (id: number, importId: number) =>
  api.delete(`/properties/${id}/indexing/imports/${importId}`);
export interface IndexingUrlFilter {
  coverage?: string;
  verdict?: string;
  in_sitemap?: "1";
  search?: string;
  page?: number;
  /** rows per page: 10 (default), 50 or 250 (MISS-0195) */
  page_size?: PageSize;
}
export const listIndexingUrls = (id: number, f: IndexingUrlFilter) =>
  api
    .get<IndexingUrlList>(`/properties/${id}/indexing/urls`, { params: f })
    .then((r) => r.data);
export const getIndexingUrl = (id: number, hash: string) =>
  api
    .get<IndexingUrlDetail>(`/properties/${id}/indexing/urls/${hash}`)
    .then((r) => r.data);
export const liveCheckIndexingUrl = (id: number, hash: string) =>
  api
    .post<IndexingLiveCheck>(
      `/properties/${id}/indexing/urls/${hash}/live-check`,
      undefined,
      { timeout: 90_000 },
    )
    .then((r) => r.data);
export const inspectIndexingUrl = (id: number, url: string) =>
  api
    .post<IndexingUrlDetail>(
      `/properties/${id}/indexing/inspect`,
      { url },
      { timeout: 90_000 },
    )
    .then((r) => r.data);
export const refreshIndexing = (id: number) =>
  api
    .post<{ started: boolean }>(`/properties/${id}/indexing/refresh`)
    .then((r) => r.data);
export const refreshAllIndexing = () =>
  api
    .post<{ started: boolean; properties: number }>("/indexing/refresh")
    .then((r) => r.data);

// ---- MISS-0204: property ownership transfer ---------------------------------

export const getPropertyTransfer = (propertyId: number) =>
  api
    .get<PropertyTransferState>(`/properties/${propertyId}/transfer`)
    .then((r) => r.data);

export const unlockPropertyTransfer = (propertyId: number) =>
  api
    .post<PropertyTransferState>(`/properties/${propertyId}/transfer/unlock`)
    .then((r) => r.data);

export const lockPropertyTransfer = (propertyId: number) =>
  api
    .post<PropertyTransferState>(`/properties/${propertyId}/transfer/lock`)
    .then((r) => r.data);

export const inviteTransfer = (
  propertyId: number,
  email: string,
  emailConfirm: string,
) =>
  api
    .post<PropertyTransferState>(`/properties/${propertyId}/transfer/invite`, {
      email,
      email_confirm: emailConfirm,
    })
    .then((r) => r.data);

export const resendTransfer = (id: number) =>
  api
    .post<PropertyTransferState>(`/transfers/${id}/resend`)
    .then((r) => r.data);

export const cancelTransfer = (id: number) =>
  api
    .post<PropertyTransferState>(`/transfers/${id}/cancel`)
    .then((r) => r.data);

export const getTransfers = (direction: "outgoing" | "incoming") =>
  api
    .get<{ items: Transfer[] }>("/transfers", { params: { direction } })
    .then((r) => r.data.items);

export const getTransferEvents = (id: number) =>
  api
    .get<{ items: TransferEvent[] }>(`/transfers/${id}/events`)
    .then((r) => r.data.items);

export const previewIncomingTransfer = (id: number) =>
  api.get<TransferPreview>(`/transfers/${id}/preview`).then((r) => r.data);

export const acceptIncomingTransfer = (id: number) =>
  api
    .post<{ status: "completed"; property_id: number; transfer_id: number }>(
      `/transfers/${id}/accept`,
    )
    .then((r) => r.data);

export const previewTransfer = (code: string) =>
  api.post<TransferPreview>("/transfers/preview", { code }).then((r) => r.data);

export const acceptTransfer = (code: string) =>
  api
    .post<{ status: "completed"; property_id: number; transfer_id: number }>(
      "/transfers/accept",
      { code },
    )
    .then((r) => r.data);

// ---- Google connection (MISS-0090) ------------------------------------------

export const getGoogleConnection = () =>
  api.get<GoogleConnectionState>("/google/connection").then((r) => r.data);

/** Address of Google's consent page; the browser is sent there. */
export const startGoogleConnect = () =>
  api.post<{ url: string }>("/google/connect").then((r) => r.data.url);

export const finishGoogleConnect = (body: {
  state: string;
  code?: string;
  error?: string;
}) => api.post("/google/callback", body).then(() => undefined);

export const getGoogleProperties = () =>
  api
    .get<{ items: GoogleProperty[] }>("/google/properties")
    .then((r) => r.data.items);

export const addGoogleProperties = (siteUrls: string[]) =>
  api
    .post<{
      added: { id: number; site_url: string }[];
      skipped: { site_url: string; reason: string }[];
    }>("/google/properties", { siteUrls })
    .then((r) => r.data);

export const disconnectGoogle = () =>
  api
    .delete<{ removed: boolean; revoked: boolean }>("/google/connection")
    .then((r) => r.data);
