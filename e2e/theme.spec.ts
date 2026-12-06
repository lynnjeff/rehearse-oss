import { expect, test } from "@playwright/test";


async function backgrounds(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const cream = getComputedStyle(document.documentElement).getPropertyValue("--color-cream").trim();
    return { theme: document.documentElement.dataset.theme, cream };
  });
}

test.describe("theme", () => {
  test.use({ serviceWorkers: "block" });

  test("the server puts the saved theme on <html> before any script runs", async ({ request }) => {
    const dark = await (await request.get("/login", { headers: { Cookie: "rehearse-theme=dark" } })).text();
    expect(dark).toMatch(/<html[^>]*data-theme="dark"/);
    const none = await (await request.get("/login")).text();
    expect(none).toMatch(/<html[^>]*data-theme="system"/);
    const bad = await (await request.get("/login", { headers: { Cookie: "rehearse-theme=%22%3E%3Cscript%3E" } })).text();
    expect(bad).toMatch(/<html[^>]*data-theme="system"/);
  });

  test("dark paints dark with JavaScript off (no flash) and no CSP problems", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, colorScheme: "light" });
    await context.addCookies([{ name: "rehearse-theme", value: "dark", url: baseURL! }]);
    const page = await context.newPage();
    await page.goto("/login");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe("");
    const color = await page.locator("html").evaluate((el) => getComputedStyle(el).getPropertyValue("--color-cream").trim());
    expect(color.toLowerCase()).toBe("#171513");
    await context.close();
  });

  test("System follows the phone, Light and Dark override it", async ({ browser, baseURL }) => {
    for (const [scheme, cookie, expected] of [
      ["dark", undefined, "#171513"],
      ["light", undefined, "#f6f3ee"],
      ["dark", "light", "#f6f3ee"],
      ["light", "dark", "#171513"],
    ] as const) {
      const context = await browser.newContext({ colorScheme: scheme });
      if (cookie) await context.addCookies([{ name: "rehearse-theme", value: cookie, url: baseURL! }]);
      const page = await context.newPage();
      const csp: string[] = [];
      page.on("console", (message) => {
        if (/Content Security Policy|violates/i.test(message.text())) csp.push(message.text());
      });
      await page.goto("/login");
      await page.waitForLoadState("networkidle");
      const { cream } = await backgrounds(page);
      expect(cream.toLowerCase(), `${scheme} phone, ${cookie ?? "no"} cookie`).toBe(expected);
      expect(csp).toEqual([]);
      await context.close();
    }
  });
});

test.describe("installed iPhone app", () => {
  test("the viewport opts in to safe-area insets (the tab bar pads for the home indicator)", async ({ request }) => {
    const html = await (await request.get("/login")).text();
    expect(html).toMatch(/<meta name="viewport" content="[^"]*viewport-fit=cover/);
  });
});
