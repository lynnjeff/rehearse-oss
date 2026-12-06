import { describe, expect, it, vi } from "vitest";
import { runFlush, SESSION_SYNCED_EVENT, watchSynced, announceSynced, type SyncDeps, type SessionSyncedDetail } from "@/lib/offline/sync-runner";
import type { StoredSession } from "@/lib/types";

const PRACTICE = "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f";
const local = (extra: Partial<StoredSession> = {}): StoredSession =>
  ({ id: "local-abc", mode: "drill", targetRole: "Target role", lengthMinutes: 10, attitude: "neutral", startedAt: "2026-11-26T04:35:00Z", answers: [], practiceId: PRACTICE, pendingSync: true, ...extra }) as StoredSession;
const server = { ...local(), id: "11111111-2222-4333-8444-555555555555", pendingSync: false, debrief: { coachConnected: true } } as unknown as StoredSession;

function deps(response: { status: number; body?: unknown } | "throw", queue: StoredSession[] = [local()]) {
  const emitted: SessionSyncedDetail[] = [];
  const store = {
    retryParkedOnce: vi.fn(async () => 0),
    readQueue: vi.fn(async () => queue),
    completeQueued: vi.fn(async () => undefined),
    parkRejected: vi.fn(async () => undefined),
    rescheduleQueued: vi.fn(async () => undefined),
  };
  const fetchMock = vi.fn(async () => {
    if (response === "throw") throw new TypeError("network");
    return new Response(JSON.stringify(response.body ?? {}), { status: response.status });
  });
  const d: SyncDeps = { fetch: fetchMock as never, online: () => true, now: () => 1_000, store, emit: (detail) => void emitted.push(detail) };
  return { d, store, fetchMock, emitted };
}

describe("background sync runner", () => {
  it("swaps the phone copy for the server's and announces old and new ids", async () => {
    const { d, store, emitted } = deps({ status: 200, body: { session: server } });
    const result = await runFlush(d);
    expect(result).toEqual({ outcome: "synced", session: server });
    expect(store.completeQueued).toHaveBeenCalledWith("local-abc", server);
    expect(emitted).toEqual([{ oldId: "local-abc", newId: server.id, session: server }]);
  });

  it("a forced flush ignores the back-off; a routine one waits for it", async () => {
    const later = [local({ nextSyncAt: 999_999 })];
    const routine = deps({ status: 200, body: { session: server } }, later);
    await runFlush(routine.d);
    expect(routine.fetchMock).not.toHaveBeenCalled();
    const forced = deps({ status: 200, body: { session: server } }, later);
    expect((await runFlush(forced.d, { force: true, onlyId: "local-abc" })).outcome).toBe("synced");
    expect(forced.fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports one session's outcome and never announces a failed save", async () => {
    const missing = deps({ status: 200 }, []);
    expect((await runFlush(missing.d, { onlyId: "local-abc" })).outcome).toBe("not_queued");
    const failing = deps({ status: 503 });
    expect((await runFlush(failing.d, { onlyId: "local-abc" })).outcome).toBe("retry");
    expect(failing.store.rescheduleQueued).toHaveBeenCalledTimes(1);
    expect(failing.emitted).toEqual([]);
    const rejected = deps({ status: 400 });
    expect((await runFlush(rejected.d, { onlyId: "local-abc" })).outcome).toBe("rejected");
    expect(rejected.store.parkRejected).toHaveBeenCalledTimes(1);
    const offline = deps({ status: 200 });
    expect((await runFlush({ ...offline.d, online: () => false })).outcome).toBe("offline");
    expect(offline.fetchMock).not.toHaveBeenCalled();
  });
});

describe("open debrief swaps in place on the sync event", () => {
  it("swaps only the session being shown, using the id it shows right now", () => {
    const target = new EventTarget();
    let shown = "local-abc";
    const swapped: StoredSession[] = [];
    const stop = watchSynced(() => shown, (session) => {
      swapped.push(session);
      shown = session.id;
    }, target);
    const fire = (detail: SessionSyncedDetail) => target.dispatchEvent(new CustomEvent(SESSION_SYNCED_EVENT, { detail }));
    fire({ oldId: "local-other", newId: "x", session: { ...server, id: "x" } });
    expect(swapped).toEqual([]);
    fire({ oldId: "local-abc", newId: server.id, session: server });
    expect(swapped).toEqual([server]);
    expect(shown).toBe(server.id);
    fire({ oldId: "local-abc", newId: server.id, session: server });
    expect(swapped).toHaveLength(1);
    stop();
    shown = "local-abc";
    fire({ oldId: "local-abc", newId: server.id, session: server });
    expect(swapped).toHaveLength(1);
  });

  it("announceSynced fires the event on window", () => {
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    const seen: SessionSyncedDetail[] = [];
    target.addEventListener(SESSION_SYNCED_EVENT, (event) => void seen.push((event as CustomEvent<SessionSyncedDetail>).detail));
    announceSynced("local-abc", server);
    expect(seen).toEqual([{ oldId: "local-abc", newId: server.id, session: server }]);
    vi.unstubAllGlobals();
  });
});
