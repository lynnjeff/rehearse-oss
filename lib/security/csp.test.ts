import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy } from "@/lib/security/csp";

describe("content security policy", () => {
  it("uses a nonce for scripts and does not allow inline scripts in production", () => {
    const policy = buildContentSecurityPolicy("abc123", {
      supabaseUrl: "https://example.supabase.co",
      dev: false,
    });
    expect(policy).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(policy).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).toContain("https://example.supabase.co");
    expect(policy).toContain("wss://example.supabase.co");
    expect(policy).not.toContain("*.supabase.co");
    expect(policy).toContain("https://api.x.ai");
    expect(policy).toContain("wss://api.x.ai");
    expect(policy).toContain("upgrade-insecure-requests");
  });
});

describe("deploy workflow", () => {
  const text = readFileSync(".github/workflows/deploy.yml", "utf8");
  const preview = text.split(/\n {2}production:/)[0] ?? "";

  it("never passes a production flag from the preview job", () => {
    expect(preview).not.toMatch(/--prod\b/);
  });

  it("runs production only from main after the typed confirmation", () => {
    expect(text).toContain('github.event_name == \'workflow_dispatch\'');
    expect(text).toContain("refs/heads/main");
    expect(text).toContain('"$CONFIRM" != "deploy"');
    expect(text).toMatch(/vercel deploy --prebuilt --prod/);
  });
});
