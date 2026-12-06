import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = {
  updates: [] as unknown[],
  profile: { display_name: "Sam", target_role: null as string | null } as Record<string, unknown>,
  updateError: null as null | { code: string },
};

function fakeSupabase() {
  const from = (table: string) => {
    let updating: Record<string, unknown> | null = null;
    const builder = {
      upsert: async () => ({ error: null }),
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      limit: () => builder,
      gte: () => builder,
      update: (values: Record<string, unknown>) => {
        updating = values;
        state.updates.push(values);
        return builder;
      },
      maybeSingle: async () => {
        if (updating) return state.updateError ? { data: null, error: state.updateError } : { data: updating, error: null };
        return { data: table === "profiles" ? state.profile : null, error: null };
      },
      then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }),
    };
    return builder;
  };
  return { from };
}

vi.mock("@/lib/auth/require-user", () => ({
  requireUser: vi.fn(async () => ({ user: { id: "u1" }, supabase: fakeSupabase() })),
}));
vi.mock("@/lib/xai/server", () => ({ xaiConfigured: () => true }));

const { GET, PATCH } = await import("@/app/api/me/route");

function patch(body: unknown) {
  return new Request("http://localhost/api/me", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  state.updates = [];
  state.profile = { display_name: "Sam", target_role: null };
  state.updateError = null;
});

describe("saving the target role to the account", () => {
  it("saves a tidied role and only that column", async () => {
    const response = await PATCH(patch({ targetRole: "  Plant   manager " }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ targetRole: "Plant manager" });
    expect(state.updates).toEqual([{ target_role: "Plant manager" }]);
  });

  it("turns down an empty or unreadable role", async () => {
    expect((await PATCH(patch({ targetRole: "   " }))).status).toBe(400);
    expect((await PATCH(patch("{nope"))).status).toBe(400);
    expect(state.updates).toEqual([]);
  });

  it("says it's kept on the phone if the save fails", async () => {
    state.updateError = { code: "42501" };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const response = await PATCH(patch({ targetRole: "Plant manager" }));
    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatch(/kept on this phone/);
    warn.mockRestore();
  });

  it("returns the saved role from /api/me", async () => {
    state.profile = { display_name: "Sam", target_role: "Plant manager" };
    const body = await (await GET()).json();
    expect(body.defaultRole).toBe("Plant manager");
  });
});

describe("saving the theme to the account", () => {
  it("saves a valid theme and only that column", async () => {
    const response = await PATCH(patch({ theme: "dark" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ theme: "dark" });
    expect(state.updates).toEqual([{ theme: "dark" }]);
  });

  it("turns down anything but System, Light, or Dark", async () => {
    for (const theme of ["purple", "", 3, null]) {
      expect((await PATCH(patch({ theme }))).status).toBe(400);
    }
    expect((await PATCH(patch({}))).status).toBe(400);
    expect(state.updates).toEqual([]);
  });

  it("still saves the role the old way", async () => {
    await PATCH(patch({ targetRole: "Plant manager" }));
    expect(state.updates).toEqual([{ target_role: "Plant manager" }]);
  });

  it("returns the saved theme, and leaves it out when he never picked one", async () => {
    state.profile = { display_name: "Sam", target_role: null, theme: "light" };
    expect((await (await GET()).json()).theme).toBe("light");
    state.profile = { display_name: "Sam", target_role: null, theme: null };
    expect(await (await GET()).json()).not.toHaveProperty("theme");
  });

  it("says it's kept on the phone if the account save fails", async () => {
    state.updateError = { code: "42703" };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const response = await PATCH(patch({ theme: "dark" }));
    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatch(/theme.*kept on this phone/);
    warn.mockRestore();
  });
});
