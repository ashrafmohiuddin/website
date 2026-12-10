#!/usr/bin/env node
// One-off cleanup of the R2 bucket: everything outside full/ is left over from the old pipeline.
//
//   node photos/clean-r2.mjs          list what would be deleted and what stays (deletes nothing)
//   node photos/clean-r2.mjs --yes    delete everything outside full/

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const R2_ENV = path.join(ROOT, "photos/r2.env");
const KEEP_PREFIX = "full/";

if (!fs.existsSync(R2_ENV)) {
  console.error("photos/r2.env not found. Copy photos/r2.env.example to photos/r2.env and fill it in.");
  process.exit(1);
}
const cfg = {};
for (const line of fs.readFileSync(R2_ENV, "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"#]*?)"?\s*$/);
  if (m) cfg[m[1]] = m[2];
}
const endpoint = `https://${cfg.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
const env = { ...process.env, AWS_ACCESS_KEY_ID: cfg.R2_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY: cfg.R2_SECRET_ACCESS_KEY, AWS_DEFAULT_REGION: "auto", AWS_PAGER: "" };
const aws = (args) => execFileSync("aws", [...args, "--endpoint-url", endpoint], { env }).toString();

const keys = aws(["s3", "ls", `s3://${cfg.R2_BUCKET}/`, "--recursive"])
  .split("\n")
  .map((l) => l.trim())
  .filter(Boolean)
  .map((l) => {
    const [, , size, ...rest] = l.split(/\s+/);
    return { key: rest.join(" "), size: Number(size) };
  });

const drop = keys.filter((k) => !k.key.startsWith(KEEP_PREFIX));
const keep = keys.filter((k) => k.key.startsWith(KEEP_PREFIX));
const mb = (list) => (list.reduce((s, k) => s + k.size, 0) / 1e6).toFixed(1);

const byPrefix = {};
for (const k of drop) {
  const p = k.key.includes("/") ? k.key.split("/")[0] + "/" : "(top level)";
  byPrefix[p] = (byPrefix[p] || 0) + 1;
}

console.log(`Bucket ${cfg.R2_BUCKET}: ${keys.length} files.`);
console.log(`Keep   ${keep.length} files in ${KEEP_PREFIX} (${mb(keep)} MB)`);
console.log(`Delete ${drop.length} files (${mb(drop)} MB):`);
for (const [p, n] of Object.entries(byPrefix)) console.log(`  ${p}  ${n} files`);
if (process.argv.includes("--list")) for (const k of drop) console.log(`    ${k.key}`);

if (!process.argv.includes("--yes")) {
  console.log("\nNothing deleted. Run again with --yes to delete the files above (--list prints every name).");
  process.exit(0);
}
for (const k of drop) aws(["s3", "rm", `s3://${cfg.R2_BUCKET}/${k.key}`, "--only-show-errors"]);
console.log(`Deleted ${drop.length} files.`);
