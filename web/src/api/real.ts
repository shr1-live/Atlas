import { makeDownload, makeHttp, makeStream, type TokenGetter } from "./http";
import { ApiError } from "./errors";
import { createLocalAgent } from "./local";
import { withRemote } from "./remote";
import type { Api, AiApi, AskResponse, CoreApi, DocumentUploadResult } from "./types";

export function createRealApi(
  coreUrl: string,
  aiUrl: string,
  getToken: TokenGetter,
  fetchImpl?: typeof fetch,
): Api {
  const core = makeHttp(coreUrl, getToken, fetchImpl);
  const coreDownload = makeDownload(coreUrl, getToken, fetchImpl);
  const ai = makeHttp(aiUrl, getToken, fetchImpl);
  const aiStream = makeStream(aiUrl, getToken, fetchImpl);

  const coreApi: CoreApi = {
    me: (o) => core("GET", "/api/v1/me", o),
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
    },
    chats: {
      list: (o) => core("GET", "/api/v1/chats", o),
      get: (id, o) => core("GET", `/api/v1/chats/${encodeURIComponent(id)}`, o),
      save: (id, body, o) => core("PUT", `/api/v1/chats/${encodeURIComponent(id)}`, { body, ...o }),
      remove: (id, o) => core("DELETE", `/api/v1/chats/${encodeURIComponent(id)}`, o),
      removeAll: (o) => core("DELETE", "/api/v1/chats", o),
    },
  };

  const askBody = (question: string, o?: { documentId?: string; provider?: string; previous?: string; fresh?: boolean; general?: boolean; previousAnswer?: string }) => ({
    question,
    ...(o?.documentId ? { document_id: o.documentId } : {}),
    ...(o?.previous ? { previous: o.previous } : {}),
    ...(o?.fresh ? { fresh: true } : {}),
    ...(o?.general ? { general: true } : {}),
    ...(o?.general && o.previousAnswer ? { previous_answer: o.previousAnswer.slice(0, 6000) } : {}), // the service takes at most 6000
    ...(o?.provider ? { provider: o.provider } : {}), // only when the person picked one
  });
  /** A refusal ("the documents do not say") comes with `"answer": null`; the pages read the answer as text. */
  const withAnswer = (r: AskResponse): AskResponse => (r.answer == null ? { ...r, answer: "" } : r);

  const aiApi: AiApi = {
    remote: {
      online: async (o) => ((await ai("GET", "/v1/remote", o)) as { online: boolean }).online === true,
      order: async (op, body, o) => {
        const { id } = (await ai("POST", "/v1/remote/orders", { body: { op, body }, ...o })) as { id: string };
        // The computer asks the server every 15 seconds, and more often once somebody uses the phone
        for (const end = Date.now() + 80_000; Date.now() < end; ) {
          await new Promise((r) => setTimeout(r, 1000));
          const r = (await ai("GET", `/v1/remote/orders/${encodeURIComponent(id)}`, o)) as { done: boolean; status: number; answer: unknown };
          if (!r.done) continue;
          const e = (r.answer as { error?: { code?: string; message?: string } } | null)?.error;
          if (r.status >= 400) throw new ApiError({ status: r.status, code: e?.code ?? "computer", message: e?.message ?? "The computer refused this." });
          return r.answer;
        }
        throw new ApiError({ status: 0, code: "local_unreachable", message: "Your computer did not answer." });
      },
    },
    ask: (question, o) =>
      ai<AskResponse>("POST", "/v1/ask", { body: askBody(question, o), signal: o?.signal }).then(withAnswer),
    askContext: (question, o) =>
      ai("POST", "/v1/ask/context", { body: { question, document_id: o?.documentId ?? null, ...(o?.previous ? { previous: o.previous } : {}) }, signal: o?.signal }),
    llmStatus: (o) => ai("GET", "/v1/llm/status", o),
    askStream: async (question, o) => {
      const body = askBody(question, o);
      let final: AskResponse | null = null;
      let failure: ApiError | null = null;
      const ok = await aiStream(
        "/v1/ask/stream",
        body,
        ({ event, data }) => {
          const d = (data ?? {}) as Record<string, unknown>;
          if (event === "status" && (d.phase === "searching" || d.phase === "writing")) o.onEvent({ type: "status", phase: d.phase });
          else if (event === "delta" && typeof d.text === "string") o.onEvent({ type: "delta", text: d.text });
          else if (event === "reset") o.onEvent({ type: "reset" });
          else if (event === "stats" && typeof d.tokens === "number")
            o.onEvent({ type: "stats", tokens: d.tokens, tokens_per_s: typeof d.tokens_per_s === "number" ? d.tokens_per_s : null });
          else if (event === "done") final = withAnswer(data as AskResponse);
          else if (event === "error")
            failure = new ApiError({
              status: typeof d.status === "number" ? d.status : 500,
              code: typeof d.code === "string" ? d.code : "stream_error",
              message: typeof d.message === "string" ? d.message : "",
              requestId: typeof d.request_id === "string" ? d.request_id : null,
            });
        },
        o.signal,
      );
      // No stream route on this server: the plain call gives the same answer, all at once.
      if (ok === null) return ai<AskResponse>("POST", "/v1/ask", { body, signal: o.signal }).then(withAnswer);
      if (failure) throw failure;
      if (!final) throw new ApiError({ status: 0, code: "network", message: "The answer stopped before it finished." });
      return final;
    },
    feedback: (request_id, helpful, o) => ai("POST", "/v1/feedback", { body: { request_id, helpful }, ...o }),
    listDocuments: (o) => ai("GET", "/v1/documents", o),
    uploadDocument: (input, o) => {
      const form = new FormData();
      form.append("file", input.file, input.file.name);
      form.append("department", input.department);
      form.append("title", input.title ?? "");
      form.append("visibility", input.visibility ?? "department");
      form.append("async", "1"); // index in the background: the answer is a job to poll, not a minute-long wait
      return ai<DocumentUploadResult | { job_id: string }>("POST", "/v1/documents", { form, signal: o?.signal }).then(
        async (first) => {
          if (!("job_id" in first)) return first; // an older server answered in one go
          const deadline = Date.now() + 5 * 60_000;
          for (;;) {
            if (o?.signal?.aborted) throw new ApiError({ status: 0, code: "aborted", message: "Upload cancelled." });
            await new Promise((r) => setTimeout(r, 1500));
            const job = await ai<{ status: string; result?: DocumentUploadResult; error?: { code: string; message: string } }>(
              "GET",
              `/v1/documents/jobs/${encodeURIComponent(first.job_id)}`,
              { signal: o?.signal },
            ).catch(async (e: unknown) => {
              if (e instanceof ApiError && e.status === 429) {
                // too many calls just now: the job is still running, so wait as asked and look again
                await new Promise((r) => setTimeout(r, Math.min((e.retryAfter ?? 5) * 1000, 30_000)));
                return { status: "processing" } as { status: string; result?: DocumentUploadResult; error?: { code: string; message: string } };
              }
              if (e instanceof ApiError && e.status === 404)
                throw new ApiError({ status: 404, code: "upload_lost", message: "Atlas restarted while indexing. Please upload the file again." });
              throw e;
            });
            if (job.status === "done" && job.result) return job.result;
            if (job.status === "failed")
              throw new ApiError({ status: 422, code: job.error?.code ?? "indexing_failed", message: job.error?.message ?? "Atlas could not index this file." });
            if (Date.now() > deadline)
              throw new ApiError({ status: 504, code: "timeout", message: "Indexing is taking too long. Check the Documents list in a minute." });
          }
        },
      );
    },
    deleteDocument: (id, o) => ai("DELETE", `/v1/documents/${encodeURIComponent(id)}`, o),
    security: (hours, o) => ai("GET", `/v1/admin/security?hours=${hours ?? 24}`, o),
    adminActions: (o) => ai("GET", "/v1/admin/actions?limit=100", o),
    blockAddress: (ip, hours, o) => ai("POST", "/v1/admin/security/block", { body: { ip, hours }, ...o }),
    unblockAddress: (ip, o) => ai("DELETE", `/v1/admin/security/block/${encodeURIComponent(ip)}`, o),
    alertSeen: (id, lastAt, o) => ai("POST", "/v1/admin/security/seen", { body: { id, last_at: lastAt }, ...o }),
    command: (text, pages, o) => ai("POST", "/v1/assistant/command", { body: { text, pages }, ...o }),
    understand: (text, pages, apps, o) => ai("POST", "/v1/assistant/understand", { body: { text, pages, apps }, ...o }),
    briefing: (o) => ai("GET", "/v1/briefing", o),
    reviewDocument: (id, body, o) => ai("PUT", `/v1/documents/${encodeURIComponent(id)}/review`, { body, ...o }),
    askImage: (file, question, { provider, ...o } = {}) => {
      const form = new FormData();
      form.append("file", file, file.name);
      form.append("question", question);
      if (provider) form.append("provider", provider);
      return ai("POST", "/v1/ask/image", { form, ...o });
    },
    listTasks: (o) => ai("GET", "/v1/tasks", o),
    addTask: (title, due, o) => ai("POST", "/v1/tasks", { body: { title, due }, ...o }),
    changeTask: (id, body, o) => ai("PATCH", `/v1/tasks/${encodeURIComponent(id)}`, { body, ...o }),
    deleteTask: (id, o) => ai("DELETE", `/v1/tasks/${encodeURIComponent(id)}`, o),
    askTasks: (text, today, o) => ai("POST", "/v1/tasks/ask", { body: { text, today }, ...o }),
    compare: (kind, requirements, items, o) => ai("POST", "/v1/compare", { body: { kind, requirements, items }, ...o }),
    readForCompare: (file, o) => {
      const form = new FormData();
      form.append("file", file, file.name);
      return ai("POST", "/v1/compare/read", { form, ...o });
    },
    team: {
      people: (o) => ai("GET", "/v1/people", o),
      list: (o) => ai("GET", "/v1/team/tasks", o),
      get: (id, o) => ai("GET", `/v1/team/tasks/${encodeURIComponent(id)}`, o),
      add: (body, o) => ai("POST", "/v1/team/tasks", { body, ...o }),
      change: (id, body, o) => ai("PATCH", `/v1/team/tasks/${encodeURIComponent(id)}`, { body, ...o }),
      remove: (id, o) => ai("DELETE", `/v1/team/tasks/${encodeURIComponent(id)}`, o),
      comment: (id, text, o) => ai("POST", `/v1/team/tasks/${encodeURIComponent(id)}/comments`, { body: { text }, ...o }),
      notices: (o) => ai("GET", "/v1/notices", o),
      seen: (ids, o) => ai("POST", "/v1/notices/seen", { body: ids ? { ids } : {}, ...o }),
    },
    quality: {
      overview: (o) => ai("GET", "/v1/quality", o),
      addProject: (body, o) => ai("POST", "/v1/quality/projects", { body, ...o }),
      project: (id, o) => ai("GET", `/v1/quality/projects/${encodeURIComponent(id)}`, o),
      changeProject: (id, body, o) => ai("PATCH", `/v1/quality/projects/${encodeURIComponent(id)}`, { body, ...o }),
      removeProject: (id, o) => ai("DELETE", `/v1/quality/projects/${encodeURIComponent(id)}`, o),
      readAgain: (id, o) => ai("POST", `/v1/quality/projects/${encodeURIComponent(id)}/read`, o),
      questions: (id, o) => ai("GET", `/v1/quality/projects/${encodeURIComponent(id)}/questions`, o),
      ask: (id, text, o) => ai("POST", `/v1/quality/projects/${encodeURIComponent(id)}/questions`, { body: { text }, ...o }),
      review: (id, o) => ai("GET", `/v1/quality/reviews/${encodeURIComponent(id)}`, o),
      reviewAgain: (id, o) => ai("POST", `/v1/quality/reviews/${encodeURIComponent(id)}/again`, o),
      report: (id, body, o) => ai("POST", `/v1/quality/projects/${encodeURIComponent(id)}/defects`, { body, ...o }),
      defect: (id, o) => ai("GET", `/v1/quality/defects/${encodeURIComponent(id)}`, o),
      step: (id, body, o) => ai("POST", `/v1/quality/defects/${encodeURIComponent(id)}/step`, { body, ...o }),
      comment: (id, text, o) => ai("POST", `/v1/quality/defects/${encodeURIComponent(id)}/comments`, { body: { text }, ...o }),
    },
    addGap: (question, o) => ai("POST", "/v1/gaps", { body: { question }, ...o }),
    listGaps: (o) => ai("GET", "/v1/admin/gaps", o),
    setGapDone: (key, done, o) => ai("PATCH", `/v1/admin/gaps/${encodeURIComponent(key)}`, { body: { done }, ...o }),
    deleteGap: (key, o) => ai("DELETE", `/v1/admin/gaps/${encodeURIComponent(key)}`, o),
    checkGap: (key, o) => ai("POST", `/v1/admin/gaps/${encodeURIComponent(key)}/check`, o),
    decideGap: (runId, covered, o) => ai("POST", `/v1/admin/gaps/checks/${encodeURIComponent(runId)}/decision`, { body: { covered }, ...o }),
    adminStats: (days, o) => ai("GET", `/v1/admin/stats?days=${encodeURIComponent(String(days))}`, o),
    listApps: (o) => ai("GET", "/v1/admin/apps", o),
    createApp: (body, o) => ai("POST", "/v1/admin/apps", { body, ...o }),
    rotateAppKey: (id, o) => ai("POST", `/v1/admin/apps/${encodeURIComponent(id)}/rotate-key`, o),
    updateApp: (id, body, o) => ai("PATCH", `/v1/admin/apps/${encodeURIComponent(id)}`, { body, ...o }),
    deleteApp: (id, o) => ai("DELETE", `/v1/admin/apps/${encodeURIComponent(id)}`, o),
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
    local: withRemote(createLocalAgent(fetchImpl), aiApi),
    wake: async () => {
      await Promise.all([ping(coreUrl, "/health/ready"), ping(aiUrl, "/health/live")]);
    },
  };
}
