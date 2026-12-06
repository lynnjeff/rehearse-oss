import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_THEME, isTheme, parseTheme, THEME_COOKIE, themeCookie, THEMES } from "@/lib/theme";

describe("theme values", () => {
  it("offers System, Light, Dark, with System as the default", () => {
    expect(THEMES).toEqual(["system", "light", "dark"]);
    expect(DEFAULT_THEME).toBe("system");
  });

  it("treats anything unknown as System", () => {
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("light")).toBe("light");
    for (const bad of [undefined, null, "", "DARK", "purple", "dark; Path=/", 1]) expect(parseTheme(bad)).toBe("system");
    expect(isTheme("system")).toBe(true);
    expect(isTheme("auto")).toBe(false);
  });

  it("writes a long-lived cookie the server can read on first paint", () => {
    expect(themeCookie("dark", true)).toBe(`${THEME_COOKIE}=dark; Path=/; Max-Age=31536000; SameSite=Lax; Secure`);
    expect(themeCookie("light", false)).not.toContain("Secure");
  });
});

class MemoryStorage {
  items = new Map<string, string>();
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value));
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}

describe("saving the theme", () => {
  const g = globalThis as Record<string, unknown>;
  let cookies: string[];
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    cookies = [];
    const root = { dataset: {} as Record<string, string> };
    g.document = {
      documentElement: root,
      set cookie(value: string) {
        cookies.push(value);
      },
    };
    g.location = { protocol: "https:" };
    g.localStorage = new MemoryStorage();
    fetchMock = vi.fn(async () => ({ ok: true }));
    g.fetch = fetchMock;
  });
  afterEach(() => {
    delete g.document;
    delete g.location;
    delete g.localStorage;
    vi.unstubAllGlobals();
  });

  it("applies it now, keeps it on the phone, and saves it to the account", async () => {
    const { chooseTheme, readLocalTheme } = await import("@/lib/theme-client");
    await chooseTheme("dark");
    expect((document.documentElement as unknown as { dataset: Record<string, string> }).dataset.theme).toBe("dark");
    expect(cookies.at(-1)).toContain("rehearse-theme=dark");
    expect(readLocalTheme()).toBe("dark");
    expect(fetchMock).toHaveBeenCalledWith("/api/me", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ theme: "dark" }) }));
    expect(localStorage.getItem("rehearse-theme-pending")).toBeNull();
  });

  it("keeps an offline change and sends it later instead of taking the account's old value", async () => {
    const { chooseTheme, syncThemeFromAccount, readLocalTheme } = await import("@/lib/theme-client");
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await chooseTheme("light");
    expect(localStorage.getItem("rehearse-theme-pending")).toBe("1");
    await syncThemeFromAccount("dark");
    expect(readLocalTheme()).toBe("light");
    expect(fetchMock).toHaveBeenLastCalledWith("/api/me", expect.objectContaining({ body: JSON.stringify({ theme: "light" }) }));
    expect(localStorage.getItem("rehearse-theme-pending")).toBeNull();
  });

  it("follows the account on a new device, and ignores a bad or missing value", async () => {
    const { syncThemeFromAccount, readLocalTheme } = await import("@/lib/theme-client");
    await syncThemeFromAccount(undefined);
    expect(readLocalTheme()).toBe("system");
    await syncThemeFromAccount("dark");
    expect(readLocalTheme()).toBe("dark");
    await syncThemeFromAccount("purple");
    expect(readLocalTheme()).toBe("system");
  });
});
