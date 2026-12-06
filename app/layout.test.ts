import { describe, expect, it, vi } from "vitest";

const jar = { value: undefined as string | undefined };
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (name === "rehearse-theme" && jar.value ? { value: jar.value } : undefined) }) }));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/font/google", () => ({ Fraunces: () => ({ variable: "f-serif" }), Nunito_Sans: () => ({ variable: "f-sans" }) }));
vi.mock("@/components/service-worker", () => ({ ServiceWorkerRegister: () => null }));
vi.mock("@/components/sync-queue", () => ({ SyncQueue: () => null }));
vi.mock("@/components/theme-sync", () => ({ ThemeSync: () => null }));
vi.mock("./globals.css", () => ({}));

const { default: RootLayout } = await import("@/app/layout");
const { buildContentSecurityPolicy } = await import("@/lib/security/csp");

async function themeAttr() {
  const element = (await RootLayout({ children: null })) as { props: Record<string, unknown> };
  return element.props["data-theme"];
}

describe("theme on first paint", () => {
  it("sets <html data-theme> from the cookie on the server", async () => {
    jar.value = "dark";
    expect(await themeAttr()).toBe("dark");
    jar.value = "light";
    expect(await themeAttr()).toBe("light");
  });

  it("uses System with no cookie or a bad one", async () => {
    jar.value = undefined;
    expect(await themeAttr()).toBe("system");
    jar.value = "<script>";
    expect(await themeAttr()).toBe("system");
  });

  it("needs no inline script, so the script policy stays nonce-only", () => {
    const script = buildContentSecurityPolicy("abc").split("; ").find((part) => part.startsWith("script-src"));
    expect(script).toBe("script-src 'self' 'nonce-abc' 'strict-dynamic'");
  });
});
