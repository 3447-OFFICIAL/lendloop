import { describe, expect, it } from "vitest";
import { sign, verify } from "./lib/hmac";

describe("HMAC signing", () => {
  const now = 1_765_000_000;
  it("round-trips", async () => {
    const s = await sign("k", "POST", "/p", '{"a":1}', now);
    expect(await verify("k", "POST", "/p", '{"a":1}', s.timestamp, s.signature, now)).toEqual({ ok: true });
  });
  it("fails on a changed body, path, method or secret", async () => {
    const s = await sign("k", "POST", "/p", '{"a":1}', now);
    expect((await verify("k", "POST", "/p", '{"a":2}', s.timestamp, s.signature, now)).ok).toBe(false);
    expect((await verify("k", "POST", "/q", '{"a":1}', s.timestamp, s.signature, now)).ok).toBe(false);
    expect((await verify("k", "GET", "/p", '{"a":1}', s.timestamp, s.signature, now)).ok).toBe(false);
    expect((await verify("x", "POST", "/p", '{"a":1}', s.timestamp, s.signature, now)).ok).toBe(false);
  });
  it("rejects old timestamps and a missing secret", async () => {
    const s = await sign("k", "GET", "/p", "", now - 301);
    expect(await verify("k", "GET", "/p", "", s.timestamp, s.signature, now)).toEqual({
      ok: false,
      reason: "timestamp outside allowed window",
    });
    expect((await verify(undefined, "GET", "/p", "", s.timestamp, s.signature, now)).ok).toBe(false);
  });
});
