import { describe, expect, it, vi } from "vitest";
import { refreshSessionOnce } from "@/lib/auth/refresh-client";
import { postTurn } from "@/lib/interview/turn-client";

describe("refreshSessionOnce", () => {
  it("shares one refresh between callers at the same time", async () => {
    let release: (value: Response) => void = () => undefined;
    const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise<Response>((resolve) => (release = resolve)));
    const a = refreshSessionOnce(fetch as never);
    const b = refreshSessionOnce(fetch as never);
    release(new Response("{}", { status: 200 }));
    expect(await Promise.all([a, b])).toEqual([true, true]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![0]).toBe("/api/auth/refresh");
  });

  it("runs again after the last one finished, and reports failure", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 401 }));
    expect(await refreshSessionOnce(fetch as never)).toBe(false);
    const broken = vi.fn(async () => {
      throw new TypeError("offline");
    });
    expect(await refreshSessionOnce(broken as never)).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(broken).toHaveBeenCalledTimes(1);
  });
});

describe("postTurn", () => {
  it("refreshes once after a 401 and sends the turn again", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 401 })).mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const refresh = vi.fn(async () => true);
    const result = await postTurn({ a: 1 }, { fetch, refresh });
    expect(result).toMatchObject({ kind: "response", refreshed: true });
    expect(result.kind === "response" && result.response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("never resends after a 5xx or a dropped connection (could bill twice)", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 502 }));
    const refresh = vi.fn(async () => true);
    expect((await postTurn({}, { fetch, refresh })).kind).toBe("response");
    const dropped = vi.fn().mockRejectedValueOnce(new TypeError("x"));
    expect(await postTurn({}, { fetch: dropped, refresh })).toEqual({ kind: "network" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(dropped).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });
});
