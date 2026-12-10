#!/usr/bin/env node
// Photo pipeline: photos/Done/  ->  gallery.
//
//   node photos/publish.mjs            process Done/, upload to R2, update the gallery
//   node photos/publish.mjs --local    process only, no R2 (the lightbox then uses the web copy)
//
// For every image in photos/Done/ it makes:
//   1. a small web copy   -> images/web/<slug>-<hash>.webp   (committed to Git, loads in the grid)
//   2. a watermarked copy -> R2 full/<slug>-<hash>.jpg       (opens in the lightbox)
// and writes data/photos.manifest.json, which photography.html reads.
//
// Titles, categories and tags live in photos/photos.json. New files in Done/ are added there
// automatically; edit the entry and run again. Removing a file from Done/ removes it from the
// gallery, from images/web/ and from R2 full/ on the next run.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DONE = path.join(ROOT, "photos/Done");
const META = path.join(ROOT, "photos/photos.json");
const R2_ENV = path.join(ROOT, "photos/r2.env");
const WEB_DIR = path.join(ROOT, "images/web");
const MANIFEST = path.join(ROOT, "data/photos.manifest.json");

const PUBLIC_BASE = "https://img.sashraf.in";
const R2_PREFIX = "full";

// Bump SETTINGS when the numbers below change, so every photo is rebuilt.
const SETTINGS = "v1";
const WEB_EDGE = 1600; // long edge of the grid copy
const WEB_QUALITY = 76;
const FULL_EDGE = 3840; // long edge of the watermarked copy (4K)
const FULL_QUALITY = 86;
const WATERMARK = "© Ashraf Mohiuddin";
const COPYRIGHT = `© ${new Date().getFullYear()} Ashraf Mohiuddin. All rights reserved.`;
const FONT = ["/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Helvetica.ttc"].find((f) => fs.existsSync(f));

const IMAGE_EXT = /\.(jpe?g|png|webp|tiff?|heic)$/i;
const LOCAL_ONLY = process.argv.includes("--local");

const log = (...a) => console.log(...a);
const run = (cmd, args, env) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"], env: env || process.env }).toString();

function slugify(filename) {
  return path.basename(filename, path.extname(filename)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function titleFrom(filename) {
  return path.basename(filename, path.extname(filename)).replace(/[_-]+/g, " ").trim();
}

function fileHash(file) {
  const h = createHash("sha256");
  h.update(SETTINGS);
  h.update(fs.readFileSync(file));
  return h.digest("hex").slice(0, 8);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw new Error(`${path.relative(ROOT, file)} is not valid JSON: ${e.message}`);
  }
}

function loadR2() {
  if (LOCAL_ONLY) return null;
  if (!fs.existsSync(R2_ENV)) {
    log("No photos/r2.env yet, so nothing goes to R2 this run (copy photos/r2.env.example and fill it in).");
    return null;
  }
  const env = {};
  for (const line of fs.readFileSync(R2_ENV, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"#]*?)"?\s*$/);
    if (m) env[m[1]] = m[2];
  }
  for (const k of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"]) {
    if (!env[k]) throw new Error(`photos/r2.env is missing ${k}`);
  }
  return {
    bucket: env.R2_BUCKET,
    endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    env: {
      ...process.env,
      AWS_ACCESS_KEY_ID: env.R2_ACCESS_KEY_ID,
      AWS_SECRET_ACCESS_KEY: env.R2_SECRET_ACCESS_KEY,
      AWS_DEFAULT_REGION: "auto",
      AWS_PAGER: ""
    }
  };
}

function r2(r2cfg, args) {
  return run("aws", [...args, "--endpoint-url", r2cfg.endpoint], r2cfg.env);
}

function r2ListFull(r2cfg) {
  const out = r2(r2cfg, ["s3", "ls", `s3://${r2cfg.bucket}/${R2_PREFIX}/`]);
  return out.split("\n").map((l) => l.trim().split(/\s+/).pop()).filter((k) => k && IMAGE_EXT.test(k));
}

function makeWeb(src, dest) {
  run("magick", [src, "-auto-orient", "-colorspace", "sRGB", "-resize", `${WEB_EDGE}x${WEB_EDGE}>`, "-strip", "-quality", String(WEB_QUALITY), "-define", "webp:method=6", dest]);
}

function makeFull(src, dest) {
  // Size the watermark from the final image, so it looks the same on every photo.
  const [w, h] = run("magick", [src, "-auto-orient", "-resize", `${FULL_EDGE}x${FULL_EDGE}>`, "-format", "%w %h", "info:"]).trim().split(" ").map(Number);
  const size = Math.round(Math.max(w, h) * 0.018);
  const margin = Math.round(size * 1.2);
  const font = FONT ? ["-font", FONT] : [];
  run("magick", [
    src, "-auto-orient", "-colorspace", "sRGB", "-resize", `${FULL_EDGE}x${FULL_EDGE}>`, "-strip",
    ...font, "-pointsize", String(size), "-gravity", "southeast",
    "-fill", "rgba(0,0,0,0.25)", "-annotate", `+${margin - 2}+${margin - 2}`, WATERMARK,
    "-fill", "rgba(255,255,255,0.55)", "-annotate", `+${margin}+${margin}`, WATERMARK,
    "-set", "comment", COPYRIGHT,
    "-interlace", "Plane", "-sampling-factor", "4:2:0", "-quality", String(FULL_QUALITY), dest
  ]);
}

function main() {
  fs.mkdirSync(DONE, { recursive: true });
  fs.mkdirSync(WEB_DIR, { recursive: true });

  const files = fs.readdirSync(DONE).filter((f) => IMAGE_EXT.test(f) && !f.startsWith("."));
  const meta = readJson(META, { photos: [] });
  const entries = Array.isArray(meta.photos) ? meta.photos : [];

  // Add any new file to photos.json so it can be titled later.
  const known = new Set(entries.map((e) => e.filename));
  const added = files.filter((f) => !known.has(f)).sort();
  for (const f of added) entries.push({ filename: f, title: titleFrom(f), alt: "", category: "uncategorized", tags: [] });
  if (added.length) {
    fs.writeFileSync(META, JSON.stringify({ photos: entries }, null, 2) + "\n");
    log(`Added ${added.length} new photo(s) to photos/photos.json: ${added.join(", ")}`);
  }

  const old = readJson(MANIFEST, { photos: [] });
  const oldBySlug = new Map((old.photos || []).map((p) => [p.slug, p]));
  const r2cfg = loadR2();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "photos-"));
  const onDisk = new Set(files);
  const slugs = new Set();
  const photos = [];
  let built = 0;
  let uploaded = 0;

  for (const entry of entries) {
    if (!entry || !entry.filename || entry.skip) continue;
    if (!onDisk.has(entry.filename)) {
      log(`  not in Done/, left out: ${entry.filename}`);
      continue;
    }
    const src = path.join(DONE, entry.filename);
    const slug = slugify(entry.filename);
    if (slugs.has(slug)) {
      log(`  two files share the name "${slug}", left out: ${entry.filename}`);
      continue;
    }
    slugs.add(slug);

    const hash = fileHash(src);
    const name = `${slug}-${hash}`;
    const webRel = `images/web/${name}.webp`;
    const webAbs = path.join(ROOT, webRel);
    const fullKey = `${R2_PREFIX}/${name}.jpg`;
    const prev = oldBySlug.get(slug);

    if (!fs.existsSync(webAbs)) {
      log(`  web   ${entry.filename}`);
      makeWeb(src, webAbs);
      built++;
    }
    const [width, height] = run("magick", ["identify", "-format", "%w %h", webAbs]).trim().split(" ").map(Number);

    let full = prev && prev.full === `${PUBLIC_BASE}/${fullKey}` ? prev.full : null;
    if (!full && r2cfg) {
      log(`  full  ${entry.filename} -> R2 ${fullKey}`);
      const fullTmp = path.join(tmp, `${name}.jpg`);
      makeFull(src, fullTmp);
      r2(r2cfg, ["s3", "cp", fullTmp, `s3://${r2cfg.bucket}/${fullKey}`, "--content-type", "image/jpeg", "--cache-control", "public, max-age=31536000, immutable", "--only-show-errors"]);
      fs.rmSync(fullTmp);
      full = `${PUBLIC_BASE}/${fullKey}`;
      uploaded++;
    }

    const title = String(entry.title || titleFrom(entry.filename)).trim();
    photos.push({
      slug,
      title,
      alt: String(entry.alt || title).trim(),
      category: String(entry.category || "uncategorized").trim(),
      tags: Array.isArray(entry.tags) ? entry.tags.map(String) : String(entry.tags || "").split(",").map((t) => t.trim()).filter(Boolean),
      width,
      height,
      web: `./${webRel}`,
      full
    });
  }
  fs.rmSync(tmp, { recursive: true, force: true });

  // Remove web copies that no photo uses any more (old edits, deleted photos).
  const keepWeb = new Set(photos.map((p) => path.basename(p.web)));
  let removedWeb = 0;
  for (const f of fs.readdirSync(WEB_DIR)) {
    if (f.startsWith(".") || keepWeb.has(f)) continue;
    fs.rmSync(path.join(WEB_DIR, f));
    removedWeb++;
  }

  // Mirror R2 full/ to the gallery: delete watermarked copies no photo uses any more.
  let removedR2 = 0;
  if (r2cfg) {
    const keepFull = new Set(photos.map((p) => p.full && p.full.replace(`${PUBLIC_BASE}/`, "")).filter(Boolean));
    for (const key of r2ListFull(r2cfg)) {
      const fullKey = `${R2_PREFIX}/${key}`;
      if (keepFull.has(fullKey)) continue;
      r2(r2cfg, ["s3", "rm", `s3://${r2cfg.bucket}/${fullKey}`, "--only-show-errors"]);
      removedR2++;
    }
  }

  fs.mkdirSync(path.dirname(MANIFEST), { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify({ version: 2, photos }, null, 2) + "\n");

  const noFull = photos.filter((p) => !p.full).length;
  log("");
  log(`Gallery: ${photos.length} photos. New web copies: ${built}. Uploaded to R2: ${uploaded}.`);
  if (removedWeb || removedR2) log(`Cleaned up: ${removedWeb} old web copies, ${removedR2} old R2 copies.`);
  if (noFull) log(`${noFull} photo(s) have no R2 copy yet; the lightbox shows their web copy until you run with photos/r2.env set up.`);
  log("Next: git add images/web data/photos.manifest.json photos/photos.json && git commit && git push");
}

try {
  main();
} catch (e) {
  console.error(`\nStopped: ${e.message}`);
  if (e.stderr) console.error(e.stderr.toString());
  process.exit(1);
}
