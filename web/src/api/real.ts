import { makeDownload, makeHttp, type TokenGetter } from "./http";
import type { Api, AiApi, CoreApi, DocumentUploadResult, LeaveRequest, Page } from "./types";

/**
 * Core's LeaveRequestDto (contracts/atlas-api.openapi.json) names the person user_id and user_name, has updated_at and no
 * row_version, and calls a form request "web". The pages read requester and row_version and say "form", so the real client
 * maps the DTO here, and the reject note is sent as "reason" (RejectBody). Core ignores row_version: a decision is a
 * compare-and-set on the pending status.
 */
type Wire = Record<string, unknown>;
function toRequest(d: Wire): LeaveRequest {
  const { user_id, user_name, updated_at, ...rest } = d;
  const out = { ...rest } as unknown as LeaveRequest;
  if (typeof user_id === "string") out.requester = { id: user_id, display_name: typeof user_name === "string" ? user_name : "" };
  if (out.row_version === undefined) out.row_version = typeof updated_at === "string" ? updated_at : "";
  if ((out.source as string | undefined) === "web") out.source = "form";
  return out;
}

export function createRealApi(
  coreUrl: string,
  aiUrl: string,
  getToken: TokenGetter,
  fetchImpl?: typeof fetch,
): Api {
  const core = makeHttp(coreUrl, getToken, fetchImpl);
  const coreDownload = makeDownload(coreUrl, getToken, fetchImpl);
  const ai = makeHttp(aiUrl, getToken, fetchImpl);
  const year = new Date().getFullYear();

  const coreApi: CoreApi = {
    me: (o) => core("GET", "/api/v1/me", o),
    leaveTypes: (o) => core("GET", "/api/v1/leave/types", o),
    balance: (o) => core("GET", `/api/v1/leave/balance?year=${year}`, o),
    teamCalendar: (o) => core("GET", "/api/v1/team/calendar", o),
    listRequests: async (scope, status, o) => {
      const page = await core<Page<Wire>>(
        "GET",
        `/api/v1/leave/requests?scope=${scope}${status ? `&status=${status}` : ""}&limit=50`,
        o,
      );
      return { ...page, items: page.items.map(toRequest) };
    },
    createRequest: async (body, key, o) =>
      toRequest(
        await core<Wire>("POST", "/api/v1/leave/requests", {
          body: body.source === "form" ? { ...body, source: "web" } : body,
          headers: { "Idempotency-Key": key },
          ...o,
        }),
      ),
    cancel: async (id, rv, o) =>
      toRequest(
        await core<Wire>("POST", `/api/v1/leave/requests/${encodeURIComponent(id)}/cancel`, { body: { row_version: rv }, ...o }),
      ),
    approve: async (id, rv, _note, o) =>
      toRequest(
        await core<Wire>("POST", `/api/v1/leave/requests/${encodeURIComponent(id)}/approve`, {
          body: { row_version: rv }, // Core has no approve body; a note would be ignored
          ...o,
        }),
      ),
    reject: async (id, rv, note, o) =>
      toRequest(
        await core<Wire>("POST", `/api/v1/leave/requests/${encodeURIComponent(id)}/reject`, {
          body: { reason: note, row_version: rv },
          ...o,
        }),
      ),
    listAdminUsers: (o) => core("GET", "/api/v1/admin/users", o),
    listAudit: (q, o) => {
      const p = new URLSearchParams();
      if (q?.entity_type) p.set("entity_type", q.entity_type);
      if (q?.cursor) p.set("cursor", q.cursor);
      p.set("limit", String(q?.limit ?? 25));
      return core("GET", `/api/v1/audit?${p.toString()}`, o);
    },
    exportAuditCsv: (q, o) =>
      coreDownload(`/api/v1/audit/export${q?.entity_type ? `?entity_type=${encodeURIComponent(q.entity_type)}` : ""}`, o?.signal),
    setUserStatus: (id, status, o) =>
      core("PATCH", `/api/v1/admin/users/${encodeURIComponent(id)}`, { body: { status }, ...o }),
    listInvites: (o) => core("GET", "/api/v1/admin/invites", o),
    createInvite: (body, o) => core("POST", "/api/v1/admin/invites", { body, ...o }),
    revokeInvite: (id, o) => core("DELETE", `/api/v1/admin/invites/${encodeURIComponent(id)}`, o),
    acceptInvite: (body, o) => core("POST", "/api/v1/invites/accept", { body, ...o }),
    requestAccess: (body, o) => core("POST", "/api/v1/access-requests", { body, ...o }),
    listAccessRequests: (status, o) => core("GET", `/api/v1/access-requests?status=${status ?? "pending"}&limit=100`, o),
    approveAccessRequest: (id, body, o) =>
      core("POST", `/api/v1/access-requests/${encodeURIComponent(id)}/approve`, { body, ...o }),
    rejectAccessRequest: (id, o) => core("POST", `/api/v1/access-requests/${encodeURIComponent(id)}/reject`, o),
    setup: {
      overview: (y, o) => core("GET", `/api/v1/admin/setup${y ? `?year=${encodeURIComponent(String(y))}` : ""}`, o),
      renameOrg: (name, o) => core("PATCH", "/api/v1/admin/org", { body: { name }, ...o }),
      createDepartment: (name, o) => core("POST", "/api/v1/admin/departments", { body: { name }, ...o }),
      renameDepartment: (id, name, o) =>
        core("PATCH", `/api/v1/admin/departments/${encodeURIComponent(id)}`, { body: { name }, ...o }),
      createLeaveType: (body, o) => core("POST", "/api/v1/admin/leave-types", { body, ...o }),
      updateLeaveType: (id, body, o) =>
        core("PATCH", `/api/v1/admin/leave-types/${encodeURIComponent(id)}`, { body, ...o }),
      addHoliday: (date, name, o) => core("POST", "/api/v1/admin/holidays", { body: { date, name }, ...o }),
      removeHoliday: (date, o) => core("DELETE", `/api/v1/admin/holidays/${encodeURIComponent(date)}`, o),
      applyAllowance: (body, o) => core("POST", "/api/v1/admin/allowance", { body, ...o }),
      setUserBalance: (userId, body, o) =>
        core("PUT", `/api/v1/admin/users/${encodeURIComponent(userId)}/balances`, { body, ...o }),
    },
  };

  const aiApi: AiApi = {
    ask: (question, o) =>
      ai("POST", "/v1/ask", {
        body: o?.documentId ? { question, document_id: o.documentId } : { question },
        signal: o?.signal,
      }),
    leaveDraft: (text, key, o) => ai("POST", "/v1/leave/draft", { body: key ? { text, key } : { text }, ...o }),
    feedback: (request_id, helpful, o) => ai("POST", "/v1/feedback", { body: { request_id, helpful }, ...o }),
    listDocuments: (o) => ai("GET", "/v1/documents", o),
    uploadDocument: (input, o) => {
      const form = new FormData();
      form.append("file", input.file, input.file.name);
      form.append("department", input.department);
      form.append("title", input.title ?? "");
      form.append("visibility", input.visibility ?? "department");
      return ai<DocumentUploadResult>("POST", "/v1/documents", { form, signal: o?.signal });
    },
    deleteDocument: (id, o) => ai("DELETE", `/v1/documents/${encodeURIComponent(id)}`, o),
    adminStats: (days, o) => ai("GET", `/v1/admin/stats?days=${encodeURIComponent(String(days))}`, o),
  };

  const ping = async (base: string, path: string) => {
    try {
      await (fetchImpl ?? fetch)(base.replace(/\/+$/, "") + path);
    } catch {
      /* waking is best effort */
    }
  };

  return {
    core: coreApi,
    ai: aiApi,
    wake: async () => {
      await Promise.all([ping(coreUrl, "/health/ready"), ping(aiUrl, "/health/live")]);
    },
  };
}
