# LendLoop

Borrow what you need. Lend what you don't.

A small neighborhood tool-lending app: people list tools, others ask to borrow them for a date range, owners approve or decline and mark them returned. Built with Next.js (App Router), Clerk, Convex and n8n, in TypeScript.

## What's in here

| Path | What it is |
| --- | --- |
| `src/app/page.tsx` | Public landing page: tagline, read-only list of available tools (name and category only), sign-in button |
| `src/app/(app)/*` | Signed-in views: All tools (category filter, request form), My listings, My requests, Incoming requests, Admin |
| `src/proxy.ts` | Clerk proxy (Next 16's name for middleware): everything except `/` needs a session |
| `convex/schema.ts` | Tables: `users`, `tools`, `loans`, `outbox`, `automationEvents`, `automationErrors` |
| `convex/tools.ts`, `convex/loans.ts`, `convex/admin.ts` | All business rules and access checks |
| `convex/notifications.ts` | Outbox delivery of loan events to n8n (signed, retried with backoff) |
| `convex/http.ts`, `convex/automation.ts` | Signed endpoints n8n calls: overdue list, claim, complete, error report |
| `convex/lib/hmac.ts` | HMAC signing and verification shared by both directions |
| `n8n/workflows/*.json` | Exported workflows to import into n8n |
| `n8n/src/*.js`, `n8n/build.mjs` | Source of the Code nodes; `npm run n8n:build` regenerates the JSON |
| `docker-compose.yml` | Self-hosted n8n for local use |

## Local setup

You need Node 20+, a free [Clerk](https://clerk.com) app, a free [Convex](https://convex.dev) account, and Docker (only for n8n).

1. **Install.** `npm install`
2. **Clerk.** Create an application. In the Clerk dashboard open **Integrations → Convex** and activate it; this creates the `convex` JWT template. Copy the Frontend API URL (the issuer, like `https://your-app.clerk.accounts.dev`) and the API keys.
3. **Convex.** Run `npx convex dev`. It asks you to log in, creates a dev deployment, writes `CONVEX_DEPLOYMENT` and `NEXT_PUBLIC_CONVEX_URL` to `.env.local`, regenerates `convex/_generated`, and keeps pushing functions while it runs. Then set the server-side variables:
   ```bash
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://your-app.clerk.accounts.dev
   npx convex env set LENDLOOP_OUTBOUND_SECRET "$(openssl rand -hex 32)"   # Convex -> n8n
   npx convex env set LENDLOOP_INBOUND_SECRET  "$(openssl rand -hex 32)"   # n8n -> Convex
   # once n8n is reachable (step 6):
   npx convex env set N8N_LOAN_EVENT_WEBHOOK_URL https://<public-n8n-url>/webhook/lendloop/loan-event
   ```
4. **Next.js.** Add the Clerk keys to `.env.local` (see `.env.example`), then `npm run dev` and open http://localhost:3000.
5. **Make yourself admin.** Sign in once, then:
   ```bash
   npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
   ```
   Roles can only be changed this way; no client call can promote a user.
6. **n8n.**
   ```bash
   cp n8n/.env.example n8n/.env      # same two secrets as Convex, plus CONVEX_SITE_URL (https://<deployment>.convex.site)
   docker compose up -d
   docker compose exec n8n n8n import:workflow --separate --input=/workflows
   ```
   Open http://localhost:5678, then activate **LendLoop - Loan request notifications** and **LendLoop - Daily overdue reminders** (the error handler runs on its own). Convex runs in the cloud, so it needs a public URL for the webhook: run a tunnel such as `ngrok http 5678`, start n8n with `N8N_WEBHOOK_URL=<tunnel url>`, and put the production webhook URL in `N8N_LOAN_EVENT_WEBHOOK_URL`. If n8n Cloud is used instead, set the same three variables there.

Checks: `npm test` (27 tests), `npm run lint`, `npm run typecheck`, `npm run build`.

Without the webhook URL set, the app works fully; loan events simply wait in the outbox as failed deliveries and show up under Admin → Automation errors.

## Architecture

```
Browser ── Clerk (sign-in, JWT) ──▶ Next.js (UI only)
   │                                      │
   └──── Convex React client (JWT) ───────┘
                    │
                 Convex  ── queries / mutations: every rule enforced here
                    │
     outbox row ──▶ scheduled action ── signed POST ──▶ n8n: Loan request notifications
                    ▲                                        │ claim ▸ notify ▸ complete
                    └──────── signed HTTP endpoints ◀────────┤
                                                             │ n8n: Daily overdue reminders (09:00)
                                                             │ n8n: Error handler ▸ /n8n/workflow-errors
```

- **Next.js** renders pages and calls Convex through `ConvexProviderWithClerk`. It holds no business logic and no server secrets beyond Clerk's.
- **Convex** owns all data and rules. Every query and mutation looks up the caller from the verified Clerk JWT (`ctx.auth`), never from arguments.
- **Events out:** each loan state change (requested, approved, declined, cancelled, returned) writes an `outbox` row in the same transaction and schedules delivery, so an event can't be lost if the mutation commits, and can't be sent if it doesn't. Delivery is retried with exponential backoff (10 s, 20 s, 40 s, 80 s, 160 s; 6 attempts). After the last attempt the failure is written to `automationErrors`, which admins see in the app.
- **Calls in:** n8n calls four Convex HTTP routes, all behind one `signed()` wrapper (size limit, HMAC check, JSON parse, typed error mapping).
- **Idempotency:** before notifying, n8n *claims* a key (`notify:<loanId>:<event>` or `reminder:<loanId>:<YYYY-MM-DD>`). A key already sent, or claimed less than 15 minutes ago, is refused; a failed or stale claim can be retried. *Complete* on a sent key is a no-op. So Convex redelivering an event, n8n retrying a node, or the daily workflow running twice never notifies twice or double-writes.
- **Automation activity** is shown on each loan in My requests, Incoming requests and Admin, e.g. "Reminder sent 2 days ago".

## Roles and rules (enforced in Convex)

- Signed out: only `tools.listPublic`, which returns name and category of available tools. No ids, owners or descriptions.
- User: create, edit and delete only their own listings; request to borrow others' tools (not their own, dates not in the past, at most 30 days, one open request per tool); approve, decline and mark returned only on their own tools; cancel only their own pending requests. A tool on loan can't be approved again or deleted.
- Admin: remove any listing (pending requests on it are cancelled and borrowers notified), view all loans and users, set or clear **Trusted Lender**, see automation errors. Admins can't edit other people's listings.

These are covered by tests in `convex/lendloop.test.ts`; the UI hides buttons, but hiding is not what protects anything.

## Security and data-minimization decisions

- **HMAC both ways.** `X-LendLoop-Signature: v1=<hex HMAC-SHA256>` over `"<timestamp>.<METHOD>.<path>.<raw body>"`, with `X-LendLoop-Timestamp` checked to ±5 minutes. Binding method and path stops a valid signature for one route being replayed on another; the timestamp window limits replays of the same call; idempotency keys make any replay inside the window harmless. Comparison is constant time. Separate secrets per direction, so a leaked n8n secret can't forge events to n8n and vice versa.
- **Secrets** live only in the Convex deployment's environment and n8n's environment (`n8n/.env`, git-ignored). The exported workflow JSON contains none; a test checks that.
- **n8n gets the minimum:** the loan event carries event id and type, loan id, status and dates, tool name, and the one recipient's name and email. Never the other party's email, descriptions or Clerk ids. The overdue list carries tool name, end date, days overdue and the borrower's name and email.
- **Public page** returns two fields per tool. The signed-in board shows the owner's display name and Trusted badge, not their email. `users.me` doesn't echo the email back; only admins see emails.
- **Roles never come from the client.** `users.store` copies name and email from the verified JWT and always creates `role: "user"`.
- **Input validation:** Convex validators on every argument, length limits and trimming on text, ISO date checks, 16 KB body limit on HTTP routes. Error responses don't say which signature check failed.
- **Soft delete** for listings keeps loan history consistent.
- Basic security headers in `next.config.ts`; n8n is bound to 127.0.0.1 in compose.

## What I'd change for production

- Send real notifications from n8n (Send Email / SES node with credentials) instead of the mock Code nodes, and add unsubscribe preferences.
- Keep the HMAC secrets in n8n's credential store or an external secrets manager instead of environment variables, and rotate them (accept two secrets during rotation).
- Add a nonce/replay cache for inbound calls instead of relying on the timestamp window plus idempotency.
- A Convex cron to re-drive `failed` outbox rows after an outage, and alerting on `automationErrors`.
- Run n8n in queue mode with Postgres, behind TLS, with a pinned image version and basic-auth/SSO on the editor.
- Pagination on the tool and loan lists; per-user rate limits on requests.
- Content Security Policy tuned for Clerk and Convex; Clerk webhooks to keep user records in sync and handle account deletion.
- Time zones per user for "overdue" (today it's UTC dates).

## Notes

- `convex/_generated` is committed so the project typechecks before the first `npx convex dev`. It was generated offline from Convex's own templates; `npx convex dev` regenerates it.
- n8n workflows are tested by running their Code nodes in a small emulator against a real Convex test backend (`n8n/workflows.test.ts`): signature verification, claim, write-back, duplicate deliveries, tampered events and the error workflow. They have not yet been run inside a live n8n instance.
