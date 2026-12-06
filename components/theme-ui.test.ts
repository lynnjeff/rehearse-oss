import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }) }));

const { ThemePicker } = await import("@/components/shell");

describe("Theme setting", () => {
  it("offers System, Light, and Dark, with System picked by default", () => {
    const html = renderToStaticMarkup(createElement(ThemePicker));
    expect(html).toContain("THEME");
    for (const label of ["System", "Light", "Dark"]) expect(html).toContain(`>${label}</button>`);
    expect(html).toMatch(/aria-pressed="true"[^>]*>System</);
  });

  it("lives in the initials menu next to Past sessions and Sign out", () => {
    const source = readFileSync(path.join(process.cwd(), "components/shell.tsx"), "utf8");
    const menu = source.slice(source.indexOf("function Avatar("), source.indexOf("export function ThemePicker"));
    expect(menu).toContain("<ThemePicker />");
    expect(menu).toContain("Past sessions");
    expect(menu).toContain("Sign out");
  });

  it("has dark colors for every themed color, for both Dark and System", () => {
    const css = readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8");
    const light = [...css.slice(css.indexOf("@theme"), css.indexOf("}", css.indexOf("@theme"))).matchAll(/--(color-[\w-]+):/g)].map((m) => m[1]!);
    const darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'), css.indexOf("@media (prefers-color-scheme: dark)"));
    const systemBlock = css.slice(css.indexOf("@media (prefers-color-scheme: dark)"));
    for (const name of light.filter((item) => !item.startsWith("color-night"))) {
      expect(darkBlock, name).toContain(`--${name}:`);
      expect(systemBlock, name).toContain(`--${name}:`);
    }
  });

  it("leaves no fixed light colors on the light-themed screens", () => {
    for (const file of ["charts.tsx", "cost-card.tsx", "debrief-screen.tsx", "progress-screen.tsx", "practice-screen.tsx", "setup-screen.tsx", "shell.tsx", "login-screen.tsx"]) {
      const source = readFileSync(path.join(process.cwd(), "components", file), "utf8");
      expect(source, file).not.toMatch(/bg-white(?![/\w-])|#[0-9a-fA-F]{6}\b/);
    }
  });
});
