import { createElement, type FunctionComponent, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AnswerDraft } from "@/lib/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }) }));
vi.mock("@/components/use-online", () => ({ useOnline: () => true }));
vi.mock("@/lib/supabase/browser", () => ({ createBrowserSupabase: () => null }));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/font/google", () => ({ Fraunces: () => ({ variable: "f" }), Nunito_Sans: () => ({ variable: "n" }) }));
vi.mock("@/components/service-worker", () => ({ ServiceWorkerRegister: () => null }));
vi.mock("@/components/sync-queue", () => ({ SyncQueue: () => null }));
vi.mock("@/components/theme-sync", () => ({ ThemeSync: () => null }));
vi.mock("@/app/globals.css", () => ({}));

const { Shell } = await import("@/components/shell");
const { DebriefScreen } = await import("@/components/debrief-screen");
const { PILL_BASE, PILL_OFF } = await import("@/components/pill-group");
const { measurementDebrief } = await import("@/lib/debrief/local");
const { viewport } = await import("@/app/layout");

const answer: AnswerDraft = {
  position: 1, question: "Q", transcript: "I stopped the line.", durationMs: 60_000, wordCount: 4, wpm: 120,
  fillerCount: 0, fillerBreakdown: {}, longPauses: 0, pauseMs: [], volumeSteadiness: 0.8, pitchSteadiness: 0.8,
};
const screen = (pull?: { onPull: () => void; busy: boolean; message?: string | null }) =>
  renderToStaticMarkup(createElement(DebriefScreen, { debrief: measurementDebrief([answer], "single"), role: "Target role", lengthMinutes: 10, attitude: "neutral", pull }));

describe("Pull review pill", () => {
  it("uses the shared pill style and shows a loading state and a plain message", () => {
    const idle = screen({ onPull: () => undefined, busy: false });
    expect(idle).toContain(">Pull review</button>");
    expect(idle).toContain(PILL_BASE);
    expect(idle).toContain(PILL_OFF);
    const busy = screen({ onPull: () => undefined, busy: true, message: "Not synced yet." });
    expect(busy).toContain("Pulling…");
    expect(busy).toMatch(/disabled=""/);
    expect(busy).toContain('role="status">Not synced yet.</p>');
  });

  it("is hidden when the page doesn't ask for it", () => {
    expect(screen()).not.toContain("Pull review");
  });
});

describe("bottom tab bar", () => {
  const page = (tab?: "home") => renderToStaticMarkup(createElement(Shell as FunctionComponent<{ tab?: "home"; children?: ReactNode }>, { tab }, createElement("p", null, "content")));

  it("is a flex child under the only scrolling area, never position:fixed or sticky", () => {
    const html = page("home");
    const nav = html.slice(html.indexOf("<nav"), html.indexOf(">", html.indexOf("<nav")));
    expect(nav).toContain("shrink-0");
    expect(nav).not.toMatch(/\b(fixed|sticky|absolute)\b/);
    expect(nav).toContain("pb-[max(10px,env(safe-area-inset-bottom))]");
    expect(html.indexOf("data-scroll-area")).toBeLessThan(html.indexOf("content"));
    expect(html.indexOf("content")).toBeLessThan(html.indexOf("<nav"));
    expect(html).toMatch(/^<div class="fixed inset-0 /);
    expect(html).toMatch(/min-h-0 flex-1 overflow-y-auto/);
  });

  it("pages without tabs keep clear of the home indicator", () => {
    const html = page();
    expect(html).not.toContain("<nav");
    expect(html).toContain("pb-[env(safe-area-inset-bottom)]");
  });

  it("the viewport opts in to safe-area insets for the installed iPhone app", () => {
    expect(viewport).toMatchObject({ viewportFit: "cover", width: "device-width", initialScale: 1 });
  });
});
