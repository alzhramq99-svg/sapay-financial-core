# AGENTS.md — SApay AI Team Protocol

This file is read by **every AI agent** working on SApay: Claude (Claude Code / claude.ai),
ChatGPT (Codex / ChatGPT GitHub connector) and Lovable. Humans: see
`docs/team/AI-TEAM-WORKFLOW.md` (Arabic).

## 0. Non‑negotiables
- SApay is a **demo/simulation only**. No real money, no bank/mobile‑money integrations,
  no real personal data. Never remove the "simulated" notices from the UI.
- **Never commit secrets** (tokens, passwords, `.env`, signing certificates). Use GitHub
  Actions secrets / Supabase / Render dashboards.
- **Never push to `main` directly.** Never merge your own PR. The owner
  (`alzhramq99-svg`, Eng. Saad Ali) merges.
- **One task = one issue = one branch = one PR.** No work without an issue number.

## 1. Who does what
| Agent | Role | Owns | Does NOT |
|---|---|---|---|
| **Claude** | Lead engineer & integrator | Backend (`sapay-core 15/src`), DB migrations, CI/workflows, iOS/Android packaging, merging Lovable designs into the real code, final technical review | Invent new visual designs without an approved Lovable/design issue |
| **ChatGPT (Codex)** | Planner, QA & cross-reviewer | Writing issues with acceptance criteria; reviewing Claude-built PRs (`@codex review`); writing tests, Arabic/English copy, docs. For Codex-built PRs, request Claude review. | Large refactors or CI changes without a Claude review |
| **Lovable** | Design lab / UI prototyping | Screens, flows, visual identity inside the Lovable project "SApay — Pro Development" | Creating branches, commits or PRs in this repo. Its output is a **design reference** that Claude re-implements here (see §2a) |
| **GitHub** | Single source of truth | Issues = task board, PRs = handoff, Actions = automatic tests | — |

## 2. The loop (every task)
1. **Plan** — ChatGPT (or the owner) opens an issue from the *Agent task* template, sets the
   `agent:*` label for who builds it, and writes acceptance criteria.
2. **Design (UI tasks only)** — a separate *Design request* issue (label `agent:lovable`), see §2a.
   Implementation waits for `design:approved`.
3. **Build** — the assigned agent (Claude or Codex only) creates branch `<agent>/<issue#>-<short-name>`
   (e.g. `claude/82-fix-login-cors`) **from `main`**, never from another feature branch.
4. **PR** — open a PR to `main` using the template, with `Closes #<issue>`. Keep it small
   (< ~400 changed lines where possible).
5. **Review** — the *other* AI reviews: Claude-built PRs are reviewed by ChatGPT
   (`@codex review`), ChatGPT-built PRs by Claude (`@claude review`). CI must be green.
6. **Merge** — the owner merges. Then the branch is deleted.

## 2a. How Lovable work flows through GitHub
Lovable has **no write access to this repository**. A UI change is always two linked issues:

| Step | Where | Who | Output |
|---|---|---|---|
| 1. Design request | GitHub issue from *Design request* template, labels `agent:lovable` + `status:todo` | Owner or ChatGPT | The prompt to give Lovable + acceptance criteria |
| 2. Prototype | Lovable project "SApay — Pro Development" | Owner types the prompt in Lovable (Claude may send it through the Lovable connector **only when the owner asks**, because it spends Lovable credits) | Updated preview |
| 3. Design hand-off | Comment on the design issue | Whoever ran Lovable | Preview link, screenshots (AR + EN, iPhone size), Lovable commit SHA, list of screens/components/tokens/states |
| 4. Approval | Design issue | Owner only | Label `design:approved`, issue closed |
| 5. Implementation | New issue "Implement design #N", label `agent:claude` | Claude | Normal §2 loop: branch `claude/<issue#>-…` from `main` → PR → `@codex review` |

Rules: never copy Lovable-generated backend, Supabase client/keys, auth or analytics code
into this repo — only the visual result (layout, tokens, copy). If Lovable's own GitHub sync
is enabled, it must point to a **separate** repository used read-only as a reference; that
repository is never merged into `sapay-financial-core`.

## 3. Branch rules
- Trunk = `main`. Staging deploys come **from `main`** (tag or `deploy/render-staging`
  fast-forwarded from `main` only).
- **No stacked PRs** (PR based on another feature branch). If you need unmerged work,
  wait for it to land in `main` or ask in the issue.
- Branch prefixes: `claude/`, `codex/`, `owner/`. (No `lovable/` branches — see §2a.)

## 4. Handoff comments (how agents talk to each other)
Post in the issue/PR, always in this shape:
```
HANDOFF → @claude | @codex | owner
Done: …
Not done / risks: …
Next step for you: …
How to verify: …
```

## 5. Project facts
- Backend: NestJS 11 + TypeScript + PostgreSQL (moving to Supabase project `sapay`,
  region ap-south-1). Code in `sapay-core 15/` (rename to `backend/` is tracked in an issue —
  do not rename in unrelated PRs).
- Mobile: Capacitor (iOS + Android) — `sapay-core 15/mobile`.
- Commands (run inside `sapay-core 15/`): `npm ci`, `npm test`, `npm run build`, `npm run lint`.
- Backend/unit CI and local backend development use Node 22. iOS workflows currently use Node 20; follow each workflow's configured version unless it is deliberately updated.
- Languages: Arabic first (RTL) + English. All user-facing strings in both.
