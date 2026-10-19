# GROUND RULES (for all work on this project)

1. Work only on branch feature/reorder-engine (or a branch I name). Never commit to main. Do not push, merge or deploy unless I explicitly say so in that message.
2. Never connect to, migrate, reset, seed or write to the production database (the Railway one). Use only a local or separate development database. If DATABASE_URL looks like production, stop and ask me. Never print, log or commit any secret, password, token or .env value. Make sure .env files are in .gitignore.
3. Plan before code: for every task first write a short plan (files to change, data model changes, risks, tests) and wait for my "go" before editing anything.
4. Database changes must be proper Prisma migrations (prisma migrate dev), never db push, because Railway runs `prisma migrate deploy`. Every migration must be safe to apply to a database that already has data.
5. Business rules live in small pure functions with automated tests (eligibility, pending-sale matching, pause/retry dates, working-day calendar, order classification). After each task run the full test suite, typecheck and lint and show me the result.
6. Every permission check is enforced on the server, not only by hiding buttons. Roles: OWNER, MANAGER, AGENT, WHATSAPP_OPERATOR.
7. Every important change (assignments, Stop-list moves, settings, downloads, undo) is written to the audit log.
8. Nothing is hard-coded that docs/REQUIREMENTS.md calls a "setting": put it in Settings with the default from the requirements.
9. Small steps: one task at a time, reviewable commits with clear messages.
10. The live system holds real data. Never delete, reset, truncate or overwrite existing customers, orders, call history, users or settings, and never run seed or import scripts that do so. Any sample or demo rows that still exist are only flagged, never removed. Moving to the new features is additive and switch by switch, as described in docs/PLAN.md section 13.
11. The business requirements are in docs/REQUIREMENTS.md. Read the relevant sections before each task, and tell me if the code or my request conflicts with them.
