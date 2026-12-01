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
| **ChatGPT (Codex)** | Planner, QA & second reviewer | Writing issues with acceptance criteria, reviewing every PR (`@codex review`), writing tests, Arabic/English copy, docs | Large refactors or CI changes without a Claude review |
| **Lovable** | Design lab / UI prototyping | Screens, flows, visual identity in the Lovable project "SApay — Pro Development" | Shipping to production directly; Lovable output is a **reference** that Claude ports into this repo |
| **GitHub** | Single source of truth | Issues = task board, PRs = handoff, Actions = automatic tests | — |

## 2. The loop (every task)
1. **Plan** — ChatGPT (or the owner) opens an issue from the *Agent task* template, sets the
   `agent:*` label for who builds it, and writes acceptance criteria.
2. **Design (UI tasks only)** — Lovable builds/updates the screen; the issue gets the Lovable
   preview link + screenshot and label `design:approved` once the owner approves.
3. **Build** — the assigned agent creates branch `<agent>/<issue#>-<short-name>`
   (e.g. `claude/82-fix-login-cors`) **from `main`**, never from another feature branch.
4. **PR** — open a PR to `main` using the template, with `Closes #<issue>`. Keep it small
   (< ~400 changed lines where possible).
5. **Review** — the *other* AI reviews: Claude-built PRs are reviewed by ChatGPT
   (`@codex review`), ChatGPT-built PRs by Claude (`@claude review`). CI must be green.
6. **Merge** — the owner merges. Then the branch is deleted.

## 3. Branch rules
- Trunk = `main`. Staging deploys come **from `main`** (tag or `deploy/render-staging`
  fast-forwarded from `main` only).
- **No stacked PRs** (PR based on another feature branch). If you need unmerged work,
  wait for it to land in `main` or ask in the issue.
- Branch prefixes: `claude/`, `codex/`, `lovable/`, `owner/`.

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
- Node 22 everywhere (CI and local).
- Languages: Arabic first (RTL) + English. All user-facing strings in both.
