# Atlas: ask your company documents, and handle leave, safely

Gamma: Create new > Paste in text, and paste this file. Each `---` starts a new card. To keep the exact slides instead, use Import > PowerPoint with `Atlas-Showcase.pptx`.

---

# Atlas
Ask your documents. Request leave. AI helps, people decide.

Live at atlas-wheat-eta.vercel.app · v0.5.1

---

# Why Atlas
- Policy answers are buried in PDFs, and people ask HR the same questions again and again
- Generic chatbots make up answers and can leak another team's documents
- Leave lives in email threads with no audit trail
- Atlas: answers only from your own department's documents, always with sources, and a leave flow where a person makes every decision

---

# Ask, with sources
- A chat page with New chat and Recent chats
- Every answer cites the passage it comes from
- When the documents do not say, Atlas says "Not in your documents" instead of guessing
- A "Helpful?" button for feedback; the question text is never stored

---

# Attach and ask in one box
- Drop a txt, md, pdf or docx file (up to 2 MB) into the composer
- The file is parsed in a sandbox and scanned for prompt injection
- Flagged files stay hidden until an admin looks at them
- Limits: 5 uploads a minute and 20 documents per person

---

# Leave: AI proposes, a person decides
- Type "two days off next Friday" and AI fills in the form
- The employee checks the form and presses Send
- Only the person's manager can approve or reject; nobody can approve their own request
- The team calendar shows approved leave only, for your department

---

# Admin setup
- Company, departments, leave types, yearly allowance and holidays
- A checklist shows what is still missing
- Invite people, approve access requests, read the append-only audit log

---

# Works everywhere
- Light and dark themes
- Phone, tablet, laptop and wide screens, with no sideways scroll
- WCAG 2.2 AA; axe found 0 violations
- Browser extension for Chrome and Edge

---

# Architecture
- Web: React 18 + Vite + TypeScript on Vercel
- Core API: .NET 10 + EF Core on Render, 35 routes
- AI service: Python FastAPI on Render, 10 routes and 3 MCP tools
- Supabase: Auth (JWT) and Postgres with a core schema and an ai schema (pgvector)
- Gemini is optional; without a key, Atlas quotes the passage

---

# Security gates on every request
1. JWT is checked against Supabase's public keys
2. Role and departments come from the database, not from the token
3. The department filter is inside the SQL query
4. Passages are treated as data, and citations are checked
5. The AI service has no route that creates, approves or rejects leave
6. CSP, HSTS, rate limits and a body size limit

---

# Quality
- 1,381 tests pass in CI: web 221, AI 749, .NET 311, hooks 100
- The eval gate passes 40 of 40, with zero tolerance for injection and leaks
- 98 tagged threat tests
- CodeQL, gitleaks and Dependabot

---

# Built with AI, with guardrails
- Claude Code with context files in every folder
- 5 agents: architect, dev, QA, code reviewer, security reviewer
- Hooks block secrets and locked files; the hooks have 100 tests
- 75 decision records; AI mistakes are logged on the day they happen
- 212 commits in 11 days; 136 of them were co-written with Claude

---

# 78% of the plan is built and live
- Weighted over 91 planned items in 12 areas
- Product security 100%, Document management 93%, Agents 90%, Leave 86%
- Lowest: Production and operations 50%
- Plus extras that were not in the plan: chat UI, Setup page, browser extension

---

# Not done yet
- Written Gemini answers in production (code is ready, the key is not set)
- Rollback, backup-and-restore and cold-start drills
- Playwright in CI, 20 more eval cases
- Admin AI stats page and audit CSV export

---

# Next steps
- Switch on Gemini and run the real-model eval
- Run the operations drills
- Add the Playwright suite to CI

Try it: atlas-wheat-eta.vercel.app · Code: github.com/shr1-live/Atlas
