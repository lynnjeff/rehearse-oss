import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const FORBIDDEN = ["XAI_API_KEY", "RESEND_API_KEY", "SUPABASE_SERVICE_ROLE_KEY"];

function walk(dir: string, acc: string[] = []): string[] {
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return acc;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name === "api") continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, acc);
    else if (/\.(tsx|ts|jsx|js|css)$/.test(name)) acc.push(full);
  }
  return acc;
}

describe("client source secret scan", () => {
  it("does not mention server secret env names in client folders", () => {
    const root = process.cwd();
    const files = [
      ...walk(path.join(root, "components")),
      ...walk(path.join(root, "app")),
      ...walk(path.join(root, "public")),
    ];
    const hits: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const needle of FORBIDDEN) {
        if (text.includes(needle)) hits.push(`${path.relative(root, file)}:${needle}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("keeps the cost rate table and math out of client code", () => {
    const root = process.cwd();
    const files = [...walk(path.join(root, "components")), ...walk(path.join(root, "app"))];
    const hits = files.filter((file) => /@\/lib\/cost\/(rates|compute|record)/.test(readFileSync(file, "utf8")));
    expect(hits.map((file) => path.relative(root, file))).toEqual([]);
  });
});
