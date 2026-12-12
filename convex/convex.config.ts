import { defineApp } from "convex/server";
import { v } from "convex/values";

// Every secret and URL the backend needs is declared here, so a deploy fails
// early when one is missing and nothing sensitive lives in the code.
const app = defineApp({
  env: {
    // Clerk Frontend API URL, used to validate Clerk-issued JWTs.
    CLERK_JWT_ISSUER_DOMAIN: v.string(),
    // n8n webhook that receives loan events (request created, approved, ...).
    N8N_LOAN_EVENT_WEBHOOK_URL: v.optional(v.string()),
    // Secret Convex uses to sign payloads it sends to n8n.
    LENDLOOP_OUTBOUND_SECRET: v.optional(v.string()),
    // Secret n8n uses to sign requests it sends to Convex HTTP endpoints.
    LENDLOOP_INBOUND_SECRET: v.optional(v.string()),
  },
});

export default app;
