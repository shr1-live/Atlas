import { makeHttp, type TokenGetter } from "./http";
import type { Api, AiApi, CoreApi, DocumentUploadResult, LeaveRequest, Page } from "./types";

export function createRealApi(
  coreUrl: string,
  aiUrl: string,
  getToken: TokenGetter,
  fetchImpl?: typeof fetch,
): Api {
  const core = makeHttp(coreUrl, getToken, fetchImpl);
  const ai = makeHttp(aiUrl, getToken, fetchImpl);
  const year = new Date().getFullYear();

  const coreApi: CoreApi = {
    me: (o) => core("GET", "/api/v1/me", o),
    leaveTypes: (o) => core("GET", "/api/v1/leave/types", o),
    balance: (o) => core("GET", `/api/v1/leave/balance?year=${year}`, o),
    teamCalendar: (o) => core("GET", "/api/v1/team/calendar", o),
    listRequests: (scope, status, o) =>
      core<Page<LeaveRequest>>(
        "GET",
        `/api/v1/leave/requests?scope=${scope}${status ? `&status=${status}` : ""}&limit=50`,
        o,
      ),
    createRequest: (body, key, o) =>
      core("POST", "/api/v1/leave/requests", { body, headers: { "Idempotency-Key": key }, ...o }),
    cancel: (id, rv, o) =>
      core("POST", `/api/v1/leave/requests/${encodeURIComponent(id)}/cancel`, { body: { row_version: rv }, ...o }),
    approve: (id, rv, note, o) =>
      core("POST", `/api/v1/leave/requests/${encodeURIComponent(id)}/approve`, {
        body: note ? { note, row_version: rv } : { row_version: rv },
        ...o,
      }),
    reject: (id, rv, note, o) =>
      core("POST", `/api/v1/leave/requests/${encodeURIComponent(id)}/reject`, {
        body: { note, row_version: rv },
        ...o,
      }),
    listAdminUsers: (o) => core("GET", "/api/v1/admin/users", o),
    setUserStatus: (id, status, o) =>
      core("PATCH", `/api/v1/admin/users/${encodeURIComponent(id)}`, { body: { status }, ...o }),
    listInvites: (o) => core("GET", "/api/v1/admin/invites", o),
    createInvite: (body, o) => core("POST", "/api/v1/admin/invites", { body, ...o }),
    revokeInvite: (id, o) => core("DELETE", `/api/v1/admin/invites/${encodeURIComponent(id)}`, o),
  };

  const aiApi: AiApi = {
    ask: (question, o) => ai("POST", "/v1/ask", { body: { question }, ...o }),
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
