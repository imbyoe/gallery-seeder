// Downloads a batch of real, varied placeholder photos (Lorem Picsum — free-license,
// Unsplash-sourced) and builds a manifest assigning each one to an album (or none, for
// the bulk "camera roll" pool) with a randomized "date taken" spread over the last
// ~18 months. Shared by both the Android and iOS seeding paths.

import { mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";

const ASPECTS = [
  [1080, 1350], // portrait
  [1350, 1080], // landscape
  [1080, 1080], // square
  [1080, 1920], // tall / story-ish
];

const EIGHTEEN_MONTHS_MS = 540 * 24 * 60 * 60 * 1000;

function randomTimestamp() {
  const now = Date.now();
  // Average two uniform draws so dates skew slightly toward "recent" (looks more real
  // than a flat distribution — most people's libraries are back-loaded).
  const a = Math.random();
  const b = Math.random();
  const t = 1 - Math.max(a, b);
  return Math.round((now - t * EIGHTEEN_MONTHS_MS) / 1000); // seconds, for both platforms
}

function buildAssignments(count, albums) {
  const cameraRollCount = Math.round(count * 0.4);
  const remaining = count - cameraRollCount;
  const perAlbum = Math.floor(remaining / albums.length);
  let leftover = remaining - perAlbum * albums.length;

  const assignments = [];
  for (let i = 0; i < cameraRollCount; i++) assignments.push(null);
  for (const album of albums) {
    let n = perAlbum;
    if (leftover > 0) {
      n += 1;
      leftover -= 1;
    }
    for (let i = 0; i < n; i++) assignments.push(album);
  }

  // shuffle so file numbering / download order doesn't correlate with album
  for (let i = assignments.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [assignments[i], assignments[j]] = [assignments[j], assignments[i]];
  }
  return assignments;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function downloadWithRetry(url, attempts = 4) {
  let lastErr;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      lastErr = err;
      if (attempt < attempts) await sleep(300 * attempt + Math.random() * 300);
    }
  }
  throw new Error(`Failed to download ${url} after ${attempts} attempts: ${lastErr.message}`);
}

async function withConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export async function fetchPhotos({ outDir, count, albums, concurrency = 16 }) {
  const photosDir = path.join(outDir, "photos");
  await rm(outDir, { recursive: true, force: true });
  await mkdir(photosDir, { recursive: true });

  const assignments = buildAssignments(count, albums);

  console.log(`Downloading ${count} placeholder photos from Lorem Picsum (concurrency ${concurrency})...`);

  const entries = await withConcurrency(assignments, concurrency, async (album, i) => {
    const [w, h] = ASPECTS[Math.floor(Math.random() * ASPECTS.length)];
    const seed = `gallery-seeder-${i}-${Math.random().toString(36).slice(2, 10)}`;
    const url = `https://picsum.photos/seed/${seed}/${w}/${h}.jpg`;
    const file = `${String(i).padStart(4, "0")}.jpg`;

    const buf = await downloadWithRetry(url);
    await writeFile(path.join(photosDir, file), buf);

    if ((i + 1) % 20 === 0 || i === assignments.length - 1) {
      console.log(`  ${i + 1}/${assignments.length}`);
    }

    return { file, album, timestamp: randomTimestamp() };
  });

  const manifest = { generatedAt: new Date().toISOString(), photos: entries };
  const manifestPath = path.join(outDir, "manifest.json");
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));

  console.log(`Done. Manifest: ${manifestPath}`);
  return { manifestPath, photosDir, manifest };
}
