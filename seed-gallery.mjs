#!/usr/bin/env node
// Bloats the iOS Simulator / Android emulator photo library with realistic-looking,
// date-varied sample photos and albums, for taking promo screenshots that don't look
// empty. See scripts/seed-gallery/README.md for details.
//
// Usage:
//   node scripts/seed-gallery/seed-gallery.mjs --platform ios|android|both [options]
//
// Options:
//   --platform <ios|android|both>   required
//   --count <n>                     total photos to generate (default 180)
//   --albums <a,b,c>                comma-separated album names
//                                    (default: "Screenshots,WhatsApp Images,Trip 2025,Family,Pets")
//   --udid <simulator-udid>         iOS: pick a specific booted simulator
//   --serial <device-id>            Android: pick a specific connected device/emulator
//   --concurrency <n>               parallel photo downloads (default 16)
//   --skip-fetch                    reuse the previously generated photos/manifest

import path from "node:path";
import { access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { fetchPhotos } from "./lib/fetch-photos.mjs";
import { seedAndroid } from "./lib/android.mjs";
import { seedIOS } from "./lib/ios.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, "output");

function parseArgs(argv) {
  const args = { count: 180, albums: "Screenshots,WhatsApp Images,Trip 2025,Family,Pets", concurrency: 16 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const takeValue = () => argv[++i];
    switch (a) {
      case "--platform": args.platform = takeValue(); break;
      case "--count": args.count = parseInt(takeValue(), 10); break;
      case "--albums": args.albums = takeValue(); break;
      case "--concurrency": args.concurrency = parseInt(takeValue(), 10); break;
      case "--udid": args.udid = takeValue(); break;
      case "--serial": args.serial = takeValue(); break;
      case "--skip-fetch": args.skipFetch = true; break;
      case "--help": case "-h": args.help = true; break;
      default:
        console.error(`Unknown argument: ${a}`);
        process.exit(1);
    }
  }
  return args;
}

function printHelp() {
  console.log(`Usage: node scripts/seed-gallery/seed-gallery.mjs --platform ios|android|both [options]

Options:
  --platform <ios|android|both>   required
  --count <n>                     total photos to generate (default 180)
  --albums <a,b,c>                comma-separated album names
                                   (default: "Screenshots,WhatsApp Images,Trip 2025,Family,Pets")
  --udid <simulator-udid>         iOS: pick a specific booted simulator
  --serial <device-id>            Android: pick a specific connected device/emulator
  --concurrency <n>               parallel photo downloads (default 16)
  --skip-fetch                    reuse the previously generated photos/manifest
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.platform) {
    printHelp();
    process.exit(args.help ? 0 : 1);
  }
  if (!["ios", "android", "both"].includes(args.platform)) {
    console.error(`Invalid --platform "${args.platform}" (expected ios, android, or both)`);
    process.exit(1);
  }

  const albums = args.albums.split(",").map((s) => s.trim()).filter(Boolean);

  let manifestPath = path.join(OUT_DIR, "manifest.json");
  let photosDir = path.join(OUT_DIR, "photos");
  let manifest;

  if (args.skipFetch) {
    try {
      await access(manifestPath);
      manifest = JSON.parse(await (await import("node:fs/promises")).readFile(manifestPath, "utf8"));
      console.log(`Reusing existing manifest (${manifest.photos.length} photos) from ${manifestPath}`);
    } catch {
      console.error("--skip-fetch was given but no previous manifest was found. Run without it first.");
      process.exit(1);
    }
  } else {
    const result = await fetchPhotos({ outDir: OUT_DIR, count: args.count, albums, concurrency: args.concurrency });
    manifest = result.manifest;
    manifestPath = result.manifestPath;
    photosDir = result.photosDir;
  }

  if (args.platform === "android" || args.platform === "both") {
    await seedAndroid({ manifest, photosDir, serial: args.serial });
  }
  if (args.platform === "ios" || args.platform === "both") {
    await seedIOS({ manifestPath, udid: args.udid });
  }

  console.log("\nAll done.");
}

main().catch((err) => {
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
