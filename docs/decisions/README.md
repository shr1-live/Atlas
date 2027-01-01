# Architecture decision records

One number series. Written from the decision table in `docs/plan/00-master-plan.md` section 3 (ticket A-080). No ADRs for cut items. To change a decision, add a new ADR that supersedes it.

| ADR | Plan ID | Decision | Status |
|---|---|---|---|
| [0001](ADR-0001-roles.md) | D-001 | Roles | Accepted |
| [0002](ADR-0002-who-approves.md) | D-002 | Who approves | Proposed (owner to confirm) |
| [0003](ADR-0003-who-uploads-and-removes-documents.md) | D-003 | Who uploads and removes documents | Accepted |
| [0004](ADR-0004-manager-scope.md) | D-004 | Manager scope | Accepted |
| [0005](ADR-0005-403-or-404.md) | D-005 | 403 or 404 | Accepted |
| [0006](ADR-0006-flagging.md) | D-006 | Flagging | Accepted |
| [0007](ADR-0007-invite.md) | D-007 | Invite | Accepted |
| [0008](ADR-0008-admin-sees-leave.md) | D-008 | Admin sees leave | Proposed (owner to confirm) |
| [0009](ADR-0009-repo-layout.md) | D-010 | Repo layout | Accepted |
| [0010](ADR-0010-contract-files.md) | D-011 | Contract files | Accepted |
| [0011](ADR-0011-adrs.md) | D-012 | ADRs | Accepted |
| [0012](ADR-0012-docs-set.md) | D-013 | Docs set | Accepted |
| [0013](ADR-0013-mcp-server-file.md) | D-014 | MCP server file | Accepted |
| [0014](ADR-0014-prompt-files.md) | D-015 | Prompt files | Accepted |
| [0015](ADR-0015-eval-files.md) | D-016 | Eval files | Accepted |
| [0016](ADR-0016-data-model.md) | D-020 | Data model | Accepted |
| [0017](ADR-0017-request-log.md) | D-021 | Request log | Accepted |
| [0018](ADR-0018-migrations.md) | D-022 | Migrations | Accepted |
| [0019](ADR-0019-raw-files.md) | D-023 | Raw files | Accepted |
| [0020](ADR-0020-upload-limit.md) | D-030 | Upload limit | Accepted |
| [0021](ADR-0021-status-codes.md) | D-031 | Status codes | Accepted |
| [0022](ADR-0022-error-body.md) | D-032 | Error body | Accepted |
| [0023](ADR-0023-health.md) | D-033 | Health | Accepted |
| [0024](ADR-0024-api-paths.md) | D-034 | API paths | Accepted |
| [0025](ADR-0025-reject-reason.md) | D-035 | Reject reason | Accepted |
| [0026](ADR-0026-idempotency.md) | D-036 | Idempotency | Accepted |
| [0027](ADR-0027-rate-limits.md) | D-037 | Rate limits | Accepted (numbers set in A-007) |
| [0028](ADR-0028-token-storage.md) | D-038 | Token storage | Accepted |
| [0029](ADR-0029-service-trust.md) | D-039 | Service trust | Accepted |
| [0030](ADR-0030-gemini-call.md) | D-040 | Gemini call | Accepted |
| [0031](ADR-0031-browser-path.md) | D-041 | Browser path | Accepted |
| [0032](ADR-0032-atlas-skills.md) | D-042 | Atlas skills | Accepted |
| [0033](ADR-0033-agent-shape.md) | D-043 | Agent shape | Accepted |
| [0034](ADR-0034-human-gates.md) | D-044 | Human gates | Accepted |
| [0035](ADR-0035-leave-statuses.md) | D-045 | Leave statuses | Accepted |
| [0036](ADR-0036-chat-to-leave.md) | D-046 | Chat to leave | Accepted |
| [0037](ADR-0037-mcp-tools.md) | D-047 | MCP tools | Accepted |
| [0038](ADR-0038-mcp-transport.md) | D-048 | MCP transport | Accepted |
| [0039](ADR-0039-streaming.md) | D-049 | Streaming | Superseded by 0076 |
| [0040](ADR-0040-model.md) | D-050 | Model | Accepted |
| [0041](ADR-0041-embeddings.md) | D-051 | Embeddings | Accepted |
| [0042](ADR-0042-email-notice.md) | D-052 | Email notice | Accepted |
| [0043](ADR-0043-retrieval.md) | D-053 | Retrieval | Accepted |
| [0044](ADR-0044-pending-on-calendar.md) | D-060 | Pending on calendar | Proposed (owner to confirm) |
| [0045](ADR-0045-cancel-and-withdraw.md) | D-061 | Cancel and withdraw | Accepted |
| [0046](ADR-0046-csp.md) | D-062 | CSP | Accepted |
| [0047](ADR-0047-design.md) | D-063 | Design | Accepted |
| [0048](ADR-0048-instruction-files.md) | D-070 | Instruction files | Accepted |
| [0049](ADR-0049-agents.md) | D-071 | Agents | Accepted |
| [0050](ADR-0050-commands.md) | D-072 | Commands | Accepted |
| [0051](ADR-0051-ids-and-branches.md) | D-073 | IDs and branches | Accepted |
| [0052](ADR-0052-local-docker.md) | D-074 | Local Docker | Accepted |
| [0053](ADR-0053-hooks-and-settings.md) | D-075 | Hooks and settings | Accepted |
| [0054](ADR-0054-branch-protection.md) | D-076 | Branch protection | Accepted |
| [0055](ADR-0055-repo-visibility.md) | D-077 | Repo visibility | Proposed (owner to confirm) |
| [0056](ADR-0056-licence.md) | D-078 | Licence | Proposed (owner to confirm) |
| [0057](ADR-0057-eval-set-size.md) | D-080 | Eval set size | Accepted |
| [0058](ADR-0058-eval-gate-every-pr-fake-model.md) | D-081 | Eval gate (every PR, fake model) | Accepted |
| [0059](ADR-0059-real-model-targets.md) | D-082 | Real-model targets | Accepted (proposal until W5 D1) |
| [0060](ADR-0060-coverage.md) | D-083 | Coverage | Accepted |
| [0061](ADR-0061-real-model-runs.md) | D-084 | Real-model runs | Accepted |
| [0062](ADR-0062-ui-tests.md) | D-085 | UI tests | Accepted |
| [0063](ADR-0063-test-sizes-estimate.md) | D-086 | Test sizes (estimate) | Accepted (estimate) |
| [0064](ADR-0064-keep-warm.md) | D-090 | Keep-warm | Accepted |
| [0065](ADR-0065-environments.md) | D-091 | Environments | Accepted |
| [0066](ADR-0066-repo-name-and-folder.md) | D-092 | Repo name and folder | Proposed (owner to confirm) |
| [0067](ADR-0067-deadline.md) | D-093 | Deadline | Proposed (owner to confirm) |
| [0068](ADR-0068-hours.md) | D-094 | Hours | Proposed (owner to confirm) |
| [0069](ADR-0069-seed-data.md) | D-095 | Seed data | Accepted |
| [0070](ADR-0070-sign-in.md) | D-096 | Sign-in | Accepted (SMTP sender: owner to confirm) |
| [0071](ADR-0071-topology-and-cold-start.md) | D-097 | Topology and cold start | Accepted |
| [0072](ADR-0072-owner-unlock.md) | D-098 | Owner unlock | Accepted |
| [0073](ADR-0073-estimate-and-cut-order.md) | D-099 | Estimate and cut order | Accepted |
| [0074](ADR-0074-runtime-versions.md) | D-100 | Runtime versions | Accepted |
| [0075](ADR-0075-request-access.md) | refines D-096 | Request access (public sign-up stays off) | Proposed (owner to confirm) |
| [0076](ADR-0076-streaming-answers.md) | supersedes D-049 | Streaming answers, shown as unchecked until verified | Proposed (owner to confirm) |
| [0077](ADR-0077-chat-history.md) | new | Chat history saved to the account | Proposed (owner to confirm) |
| [0078](ADR-0078-atlas-code-harness.md) | new; limits the "no second agent loop" rule to the document service | Atlas Code, an interactive coding agent with free tool choice | Proposed (owner to confirm) |
| [0079](ADR-0079-real-apps-on-github.md) | new | Angular and React apps are written here and built on GitHub | Proposed (owner to confirm) |
| [0080](ADR-0080-task-assistant.md) | new; limits ADR-0033 for `service/tasks.py` only | A task assistant that may change the person's own to-do list | Proposed (owner to confirm) |
| [0081](ADR-0081-team-tasks-and-quality.md) | new | Team tasks, and Quality: merged pull requests are reviewed and followed until QA closes them | Proposed (owner to confirm) |
