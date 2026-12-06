import { describe, expect, it } from "vitest";
import { classifySyncResponse, isDue, mergeUnsynced, PARKED_RETRY_VERSION, retryDelayMs, shouldRetryParked, syncTag } from "@/lib/offline/sync-policy";
import { parkedCopy, requeuedCopy } from "@/lib/offline/store";
import type { StoredSession } from "@/lib/types";

function s(id: string, startedAt: string, extra: Partial<StoredSession> = {}): StoredSession {
  return { id, mode: "drill", targetRole: "Target role", lengthMinutes: 10, attitude: "neutral", startedAt, answers: [], ...extra } as StoredSession;
}

describe("what to do after a save attempt", () => {
  it("keeps retrying network failures and server errors", () => {
    expect(classifySyncResponse(null)).toBe("retry");
    for (const status of [500, 502, 503, 504, 408, 425, 429]) expect(classifySyncResponse(status)).toBe("retry");
  });

  it("parks saves the server turned down for good", () => {
    for (const status of [400, 403, 404, 409, 413, 422]) expect(classifySyncResponse(status)).toBe("rejected");
  });

  it("waits for sign-in on 401, and is done on 2xx", () => {
    expect(classifySyncResponse(401)).toBe("signed_out");
    expect(classifySyncResponse(200)).toBe("synced");
    expect(classifySyncResponse(201)).toBe("synced");
  });

  it("waits longer after each failure, up to an hour", () => {
    expect(retryDelayMs(1)).toBe(30_000);
    expect(retryDelayMs(2)).toBe(60_000);
    expect(retryDelayMs(3)).toBe(120_000);
    expect(retryDelayMs(50)).toBe(3_600_000);
    expect(retryDelayMs(0)).toBe(30_000);
  });

  it("only tries again once the wait is over", () => {
    expect(isDue({}, 1000)).toBe(true);
    expect(isDue({ nextSyncAt: 2000 }, 1000)).toBe(false);
    expect(isDue({ nextSyncAt: 1000 }, 1000)).toBe(true);
  });
});

describe("Progress shows sessions that haven't synced", () => {
  const server = [s("srv-1", "2026-11-18T12:00:00Z", { practiceId: "p1" })];

  it("adds phone-only sessions, newest first", () => {
    const local = [
      s("local-a", "2026-11-20T12:00:00Z", { pendingSync: true, practiceId: "p2" }),
      s("local-b", "2026-11-17T12:00:00Z", { syncRejected: true }),
    ];
    expect(mergeUnsynced(server, local).map((x) => x.id)).toEqual(["local-a", "srv-1", "local-b"]);
  });

  it("hides the phone copy once the server has the same practice", () => {
    const local = [s("local-a", "2026-11-18T12:00:00Z", { pendingSync: true, practiceId: "p1" })];
    expect(mergeUnsynced(server, local).map((x) => x.id)).toEqual(["srv-1"]);
  });

  it("ignores ordinary cached copies and duplicates", () => {
    const local = [
      s("srv-1", "2026-11-18T12:00:00Z"),
      s("local-a", "2026-11-20T12:00:00Z", { pendingSync: true }),
      s("local-a", "2026-11-20T12:00:00Z", { pendingSync: true }),
    ];
    expect(mergeUnsynced(server, local).map((x) => x.id)).toEqual(["local-a", "srv-1"]);
  });

  it("tags them in plain words", () => {
    expect(syncTag({ pendingSync: true })).toBe("Not synced");
    expect(syncTag({ syncRejected: true, pendingSync: true })).toBe("Couldn't sync");
    expect(syncTag({})).toBeNull();
  });
});

describe("one more try for sessions parked before this fix", () => {
  const old = s("local-live", "2026-11-22T01:00:00Z", { mode: "live", syncRejected: true, practiceId: "p-live" });

  it("retries a session parked by an older version once", () => {
    expect(shouldRetryParked(old)).toBe(true);
    const next = requeuedCopy(old);
    expect(next).toMatchObject({ pendingSync: true, syncRejected: false, syncAttempts: 0, parkedRetryVersion: PARKED_RETRY_VERSION, practiceId: "p-live" });
    expect(shouldRetryParked(next)).toBe(false);
  });

  it("parks it for good if the server still says no, so it never loops", () => {
    const again = parkedCopy(requeuedCopy(old), 400);
    expect(again).toMatchObject({ syncRejected: true, pendingSync: false, syncRejectedStatus: 400 });
    expect(shouldRetryParked(again)).toBe(false);
  });

  it("doesn't retry sessions parked after this release", () => {
    expect(shouldRetryParked(parkedCopy(s("local-new", "2026-11-23T01:00:00Z"), 400))).toBe(false);
  });

  it("doesn't retry sessions turned down for a reason this fix can't change", () => {
    for (const status of [403, 404, 413, 422]) {
      expect(shouldRetryParked({ syncRejected: true, syncRejectedStatus: status })).toBe(false);
    }
    expect(shouldRetryParked({ syncRejected: true, syncRejectedStatus: 400 })).toBe(true);
  });

  it("leaves sessions that synced or are still queued alone", () => {
    expect(shouldRetryParked({})).toBe(false);
    expect(shouldRetryParked({ syncRejected: false })).toBe(false);
  });

  it("gives a session re-parked after the first one-time retry (version 1) one more try at version 2, then stops", () => {
    expect(PARKED_RETRY_VERSION).toBe(2);
    const reparked = { ...parkedCopy(requeuedCopy(old), 400), parkedRetryVersion: 1 };
    expect(shouldRetryParked(reparked)).toBe(true);
    const retried = requeuedCopy(reparked);
    expect(retried).toMatchObject({ pendingSync: true, syncRejected: false, parkedRetryVersion: 2, practiceId: "p-live" });
    expect(shouldRetryParked(parkedCopy(retried, 400))).toBe(false);
  });
});

