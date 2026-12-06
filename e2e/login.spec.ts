import { expect, test, type Page } from "@playwright/test";

type Problems = { csp: string[]; console: string[]; page: string[] };

// Collects CSP violations (from the DOM event and Chrome's console report),
// console errors, and uncaught page errors for one page.
async function watch(page: Page): Promise<Problems> {
  const problems: Problems = { csp: [], console: [], page: [] };
  await page.exposeFunction("__reportCsp", (line: string) => problems.csp.push(line));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = (window as unknown as { __reportCsp: (line: string) => void }).__reportCsp;
      void report(`${event.effectiveDirective} blocked ${event.blockedURI || "inline"}`);
    });
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (/Content Security Policy|violates/i.test(text)) problems.csp.push(text);
    else problems.console.push(text);
  });
  page.on("pageerror", (error) => problems.page.push(error.message));
  return problems;
}

function scriptSrc(policy: string) {
  return policy.split(";").map((part) => part.trim()).find((part) => part.startsWith("script-src")) ?? "";
}

test.describe("production build", () => {
  for (const path of ["/login", "/offline"]) {
    test(`${path} sends a strict CSP and stamps its nonce on every script`, async ({ request }) => {
      const response = await request.get(path);
      expect(response.status()).toBe(200);
      const policy = response.headers()["content-security-policy"] ?? "";
      const src = scriptSrc(policy);
      expect(src).toMatch(/'nonce-[^']+'/);
      expect(src).toContain("'strict-dynamic'");
      expect(src).not.toContain("unsafe-inline");
      expect(src).not.toContain("unsafe-eval");

      const nonce = /'nonce-([^']+)'/.exec(src)?.[1];
      const html = await response.text();
      const scripts = html.match(/<script\b[^>]*>/g) ?? [];
      expect(scripts.length).toBeGreaterThan(0);
      const missing = scripts.filter((tag) => !tag.includes(`nonce="${nonce}"`));
      expect(missing).toEqual([]);

      // A fresh nonce per request: the page must not be served from a static prerender.
      const again = await request.get(path);
      expect(scriptSrc(again.headers()["content-security-policy"] ?? "")).not.toEqual(src);
    });
  }

  test("loads with no CSP violations or console errors, service worker included", async ({ page }) => {
    const problems = await watch(page);
    await page.goto("/login");
    await page.waitForLoadState("networkidle");
    await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return;
      await Promise.race([navigator.serviceWorker.ready, new Promise((resolve) => setTimeout(resolve, 5_000))]);
    });
    await page.waitForLoadState("networkidle");
    expect(problems).toEqual({ csp: [], console: [], page: [] });
  });

  test.describe("interactive", () => {
    // Keep the worker out of the way so the mocked API route is always intercepted.
    test.use({ serviceWorkers: "block" });

    test("the sign-in form runs its React handlers", async ({ page }) => {
      const problems = await watch(page);
      const requests: string[] = [];
      // Never reach the real endpoint: it would email a sign-in code.
      await page.route("**/api/auth/request-code", async (route) => {
        requests.push(route.request().postData() ?? "");
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ message: "E2E: code requested." }),
        });
      });

      await page.goto("/login");
      await page.waitForLoadState("networkidle");
      await page.getByLabel("Email").fill("e2e@example.com");
      await page.getByRole("button", { name: "Email me a code" }).click();

      // Only client-side JavaScript can switch to the code step without a navigation.
      await expect(page.getByLabel("6-digit code")).toBeVisible();
      await expect(page.getByText("E2E: code requested.")).toBeVisible();
      expect(page.url()).not.toContain("?");
      expect(requests).toEqual([JSON.stringify({ email: "e2e@example.com" })]);

      await page.getByRole("button", { name: "Use a different email" }).click();
      await expect(page.getByLabel("Email")).toHaveValue("e2e@example.com");
      expect(problems).toEqual({ csp: [], console: [], page: [] });
    });

    test("the Supabase library loads only when he checks the code, and runs under the CSP", async ({ page }) => {
      const problems = await watch(page);
      const scripts: string[] = [];
      page.on("response", async (response) => {
        if (!response.url().includes("/_next/static/") || !response.url().endsWith(".js")) return;
        const body = await response.text().catch(() => "");
        if (body.includes("GoTrueClient")) scripts.push(response.url());
      });
      await page.route("**/api/auth/request-code", (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ message: "E2E: code requested." }) }),
      );
      // Never reach a real Supabase project from the test.
      await page.route("**/auth/v1/**", (route) =>
        route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "invalid", error_description: "E2E" }) }),
      );

      await page.goto("/login");
      await page.waitForLoadState("networkidle");
      expect(scripts).toEqual([]);

      await page.getByLabel("Email").fill("e2e@example.com");
      await page.getByRole("button", { name: "Email me a code" }).click();
      await page.getByLabel("6-digit code").fill("123456");
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page.getByText(/That code didn't work|Sign-in isn't ready/)).toBeVisible();
      expect(scripts.length).toBeGreaterThan(0);
      expect(problems).toEqual({ csp: [], console: [], page: [] });
    });
  });
});
