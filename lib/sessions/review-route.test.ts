import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-user", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/sessions/review", () => ({ rebuildReview: vi.fn() }));

const auth = await import("@/lib/auth/require-user");
const review = await import("@/lib/sessions/review");
const { POST } = await import("@/app/api/sessions/[id]/review/route");
const requireUser = vi.mocked(auth.requireUser);
const rebuild = vi.mocked(review.rebuildReview);
const ID = "11111111-1111-4111-8111-111111111111";
const call = (id: string) => POST(new Request(`http://localhost/api/sessions/${id}/review`, { method: "POST" }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  requireUser.mockResolvedValue({ user: { id: "u1", email: "j@x" }, supabase: {} } as never);
});

describe("POST /api/sessions/[id]/review", () => {
  it("needs a signed-in user", async () => {
    requireUser.mockResolvedValue({ user: null, supabase: null, reason: "unauthorized" });
    expect((await call(ID)).status).toBe(401);
    expect(rebuild).not.toHaveBeenCalled();
  });

  it("someone else's session (or a made-up id) is a 404", async () => {
    rebuild.mockResolvedValue({ status: "missing" });
    expect((await call(ID)).status).toBe(404);
    expect((await call("not-a-session")).status).toBe(404);
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild).toHaveBeenCalledWith({}, "u1", ID);
  });

  it("returns the review, says when one is being written, and when there are no words", async () => {
    rebuild.mockResolvedValueOnce({ status: "already", session: { id: ID } as never });
    const done = await call(ID);
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ status: "already", session: { id: ID } });
    rebuild.mockResolvedValueOnce({ status: "busy", message: "m" });
    expect((await call(ID)).status).toBe(202);
    rebuild.mockResolvedValueOnce({ status: "no_words", message: "m" });
    expect((await call(ID)).status).toBe(422);
    rebuild.mockResolvedValueOnce({ status: "unavailable", message: "m" });
    expect((await call(ID)).status).toBe(503);
  });
});
