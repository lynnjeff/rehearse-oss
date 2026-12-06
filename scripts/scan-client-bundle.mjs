import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const names = ["XAI_API_KEY", "RESEND_API_KEY", "SUPABASE_SERVICE_ROLE_KEY"];
// Add any strings that must stay out of the public client bundle.
const privateText = [];
const needles = [...names, ...privateText];
for (const name of names) {
  const value = process.env[name];
  if (value && value.length >= 8) needles.push(value);
}

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, acc);
    else if (/\.(js|css|json|map|txt)$/.test(name)) acc.push(full);
  }
  return acc;
}

const roots = [".next/static", ".vercel/output/static"].filter((dir) => statSync(dir, { throwIfNoEntry: false })?.isDirectory());
if (roots.length === 0) {
  console.error("No client bundle found. Run the build before the secret scan.");
  process.exit(1);
}

let failed = false;
for (const root of roots) {
  for (const file of walk(root)) {
    const text = readFileSync(file, "utf8");
    for (const needle of needles) {
      if (!text.includes(needle)) continue;
      if (privateText.includes(needle)) {
        console.error(`Private text in client bundle: ${path.relative(process.cwd(), file)} contains "${needle}"`);
        failed = true;
        continue;
      }
      const label = names.includes(needle) ? needle : "[env value]";
      console.error(`Secret pattern in client bundle: ${path.relative(process.cwd(), file)} contains ${label}`);
      failed = true;
    }
  }
}

if (failed) process.exit(1);
console.log(`Client bundle secret and private-text scan passed (${roots.join(", ")}).`);
