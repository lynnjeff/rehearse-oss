import { describe, expect, it, vi } from "vitest";
import { pullReview, PULL_NOT_YET, PULL_OFFLINE, PULL_REJECTED, showPull, type PullDeps } from "@/lib/debrief/pull";
import type { FlushResult } from "@/lib/offline/sync-runner";
import type { StoredSession } from "@/lib/types";

const PRACTICE = "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f";
const SERVER_ID = "11111111-2222-4333-8444-555555555555";
const words = [{ position: 1, question: "Q", transcript: "I stopped the line.", wordCount: 4 }] as StoredSession["answers"];
const localCopy = { id: "local-abc", mode: "drill", practiceId: PRACTICE, pendingSync: true, answers: words, debrief: { coachConnected: false } } as unknown as StoredSession;
const reviewed = { ...localCopy, id: SERVER_ID, pendingSync: false, debrief: { coachConnected: true, summary: "Clear." } } as unknown as StoredSession;
const unreviewed = { ...reviewed, debrief: { coachConnected: false, reviewSkippedReason: "coach_failed" } } as unknown as StoredSession;

function setup(routes: Record<string, { status: number; body?: unknown }>, flushResult: FlushResult = { outcome: "retry" }) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const route = routes[`${init?.method ?? "GET"} ${url}`];
    if (!route) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify(route.body ?? {}), { status: route.status });
  });
  const flush = vi.fn(async () => flushResult);
  const completeQueued = vi.fn(async () => undefined);
  const deps: PullDeps = { fetch: fetchMock as never, online: () => true, flush, completeQueued };
  return { deps, fetchMock, flush, completeQueued };
}

const byPractice = `GET /api/sessions?practiceId=${PRACTICE}`;

describe("Pull review", () => {
  it("a phone copy the server already saved and reviewed: fetch only, swap to the server id", async () => {
    const { deps, fetchMock, flush, completeQueued } = setup({ [byPractice]: { status: 200, body: { session: reviewed } } });
    const result = await pullReview(localCopy, deps);
    expect(result).toEqual({ kind: "swapped", session: reviewed });
    expect(completeQueued).toHaveBeenCalledWith("local-abc", reviewed);
    // Only a read: no save, no review request, no sync.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.every(([, init]) => !init || !(init as RequestInit).method)).toBe(true);
    expect(flush).not.toHaveBeenCalled();
  });

  it("saved on the server without a written review: asks the caller to use Get written review", async () => {
    const { deps } = setup({ [byPractice]: { status: 200, body: { session: unreviewed } } });
    expect(await pullReview(localCopy, deps)).toEqual({ kind: "needs_review", session: unreviewed });
  });

  it("not on the server yet: sends it now through the sync runner, then swaps", async () => {
    const { deps, flush } = setup({}, { outcome: "synced", session: reviewed });
    expect(await pullReview(localCopy, deps)).toEqual({ kind: "swapped", session: reviewed });
    expect(flush).toHaveBeenCalledWith("local-abc");
  });

  it("the background sync got there first: reads the saved copy", async () => {
    let calls = 0;
    const { deps } = setup({}, { outcome: "not_queued" });
    deps.fetch = vi.fn(async () => (++calls === 1 ? new Response("{}", { status: 404 }) : new Response(JSON.stringify({ session: reviewed }), { status: 200 }))) as never;
    expect(await pullReview(localCopy, deps)).toEqual({ kind: "swapped", session: reviewed });
  });

  it("still not synced: a plain message and the phone copy stays", async () => {
    expect(await pullReview(localCopy, setup({}, { outcome: "retry" }).deps)).toEqual({ kind: "pending", message: PULL_NOT_YET });
    expect(await pullReview(localCopy, setup({}, { outcome: "rejected" }).deps)).toEqual({ kind: "pending", message: PULL_REJECTED });
    const parked = { ...localCopy, pendingSync: false, syncRejected: true } as StoredSession;
    const { deps, flush } = setup({});
    expect(await pullReview(parked, deps)).toEqual({ kind: "pending", message: PULL_REJECTED });
    expect(flush).not.toHaveBeenCalled();
    const offline = setup({});
    expect(await pullReview(localCopy, { ...offline.deps, online: () => false })).toEqual({ kind: "pending", message: PULL_OFFLINE });
    expect(offline.fetchMock).not.toHaveBeenCalled();
  });

  it("a server session refetches by id and never posts", async () => {
    const { deps, fetchMock } = setup({ [`GET /api/sessions/${SERVER_ID}`]: { status: 200, body: { session: reviewed } } });
    expect(await pullReview(unreviewed, deps)).toEqual({ kind: "swapped", session: reviewed });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const missing = setup({});
    expect(await pullReview(unreviewed, missing.deps)).toEqual({ kind: "needs_review", session: unreviewed });
  });

  it("shows on phone copies and on sessions with words but no written review", () => {
    expect(showPull(localCopy)).toBe(true);
    expect(showPull(reviewed)).toBe(false);
    expect(showPull(unreviewed)).toBe(true);
    expect(showPull({ ...unreviewed, answers: [] })).toBe(false);
  });
});
