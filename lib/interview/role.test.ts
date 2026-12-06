import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanRole, MAX_ROLE_LENGTH } from "@/lib/interview/role";
import { cacheAccount, cacheSetup } from "@/lib/offline/store";
import { currentRole, fallbackSetup, readActiveSetup } from "@/lib/interview/active-setup";
import { DEFAULT_ROLE, DEFAULT_SETUP } from "@/lib/types";

class MemoryStorage {
  private items = new Map<string, string>();
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value));
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  clear() {
    this.items.clear();
  }
}

const g = globalThis as Record<string, unknown>;
beforeEach(() => {
  g.window = globalThis;
  g.localStorage = new MemoryStorage();
  g.sessionStorage = new MemoryStorage();
});
afterEach(() => {
  delete g.window;
  delete g.localStorage;
  delete g.sessionStorage;
});

describe("cleanRole", () => {
  it("tidies what he typed", () => {
    expect(cleanRole("  Plant\n  manager\t ")).toBe("Plant manager");
    expect(cleanRole("")).toBeNull();
    expect(cleanRole("   ")).toBeNull();
    expect(cleanRole(42)).toBeNull();
    expect(cleanRole("x".repeat(500))).toHaveLength(MAX_ROLE_LENGTH);
  });
});

describe("the role carries over", () => {
  it("uses the placeholder with nothing saved", () => {
    expect(currentRole()).toBe(DEFAULT_ROLE);
    expect(fallbackSetup()).toEqual({ ...DEFAULT_SETUP, role: DEFAULT_ROLE });
  });

  it("uses the account role from the server", () => {
    cacheAccount({ defaultRole: "Operations director" } as never);
    expect(currentRole()).toBe("Operations director");
  });

  it("prefers the role he last typed over the account role", () => {
    cacheAccount({ defaultRole: "Operations director" } as never);
    cacheSetup({ ...DEFAULT_SETUP, role: "Plant manager" });
    expect(fallbackSetup().role).toBe("Plant manager");
    // A new tab has no active setup, so it falls back to the saved one.
    expect(readActiveSetup().role).toBe("Plant manager");
  });

  it("ignores a blank saved role", () => {
    cacheAccount({ defaultRole: "Operations director" } as never);
    cacheSetup({ ...DEFAULT_SETUP, role: "  " });
    expect(fallbackSetup().role).toBe("Operations director");
  });

  it("falls back when the active setup is damaged", () => {
    cacheSetup({ ...DEFAULT_SETUP, role: "Plant manager" });
    sessionStorage.setItem("rehearse-active-setup", "{not json");
    expect(readActiveSetup().role).toBe("Plant manager");
  });
});
