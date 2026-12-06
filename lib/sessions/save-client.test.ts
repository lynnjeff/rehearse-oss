import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { postSessionWithRetry, SAVE_RETRY_DELAY_MS, type SaveDeps } from "@/lib/sessions/save-client";
import type { StoredSession } from "@/lib/types";

const PRACTICE = "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f";
const session = { id: "local-abc", mode: "drill", practiceId: PRACTICE, answers: [] } as unknown as StoredSession;
const saved = { ...session, id: "11111111-2222-4333-8444-555555555555" } as StoredSession;

function deps(...responses: Array<number | "throw">) {
  const sent: string[] = [];
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    sent.push(String(init?.body));
    const next = responses.shift();
    if (next === "throw" || next === undefined) throw new TypeError("network");
    return new Response(next === 200 ? JSON.stringify({ session: saved }) : "{}", { status: next });
  });
  const wait = vi.fn(async () => undefined);
  const d: SaveDeps = { fetch: fetchMock as never, wait, online: () => true };
  return { d, fetchMock, wait, sent };
}

describe("saving a finished session: one retry, then the phone copy", () => {
  it("first try works: no retry", async () => {
    const { d, fetchMock, wait } = deps(200);
    expect(await postSessionWithRetry(session, d)).toEqual(saved);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });

  it("fails, then works on the retry a few seconds later, sending the same session", async () => {
    for (const first of ["throw", 500, 425] as const) {
      const { d, fetchMock, wait, sent } = deps(first, 200);
      expect(await postSessionWithRetry(session, d)).toEqual(saved);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(wait).toHaveBeenCalledWith(SAVE_RETRY_DELAY_MS);
      expect(sent[0]).toBe(sent[1]);
      expect(JSON.parse(sent[1]!).practiceId).toBe(PRACTICE);
    }
  });

  it("fails twice: null, so the caller keeps it on the phone", async () => {
    const { d, fetchMock } = deps("throw", 503);
    expect(await postSessionWithRetry(session, d)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("doesn't retry what a retry can't fix, offline, or without a practice id", async () => {
    for (const status of [400, 401]) {
      const { d, fetchMock } = deps(status, 200);
      expect(await postSessionWithRetry(session, d)).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
    const offline = deps("throw", 200);
    expect(await postSessionWithRetry(session, { ...offline.d, online: () => false })).toBeNull();
    expect(offline.fetchMock).toHaveBeenCalledTimes(1);
    const noKey = deps("throw", 200);
    expect(await postSessionWithRetry({ ...session, practiceId: undefined }, noKey.d)).toBeNull();
    expect(noKey.fetchMock).toHaveBeenCalledTimes(1);
  });

  it("the drill, question and live saves all use it before falling back to the phone copy", () => {
    for (const file of ["drill-screen.tsx", "question-screen.tsx", "live-screen.tsx"]) {
      const source = readFileSync(path.join(__dirname, "../../components", file), "utf8");
      expect(source).toContain("await postSessionWithRetry(session)");
      expect(source).not.toContain('fetch("/api/sessions"');
      const retry = source.indexOf("await postSessionWithRetry(session)");
      expect(source.indexOf("await queueSession(session)", retry)).toBeGreaterThan(retry);
      expect(source).toContain("claimOnce");
    }
  });
});
