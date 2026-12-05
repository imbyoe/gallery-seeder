// Seeds the iOS Simulator's Photos library with both a bulk "Camera Roll" pool and named
// albums. simctl has no command for creating custom albums, so this drives a throwaway
// Xcode project (generated on the fly with xcodegen) containing a PhotoKit unit test that
// imports each photo and files it into a PHAssetCollection, setting creationDate directly.

import { execFileSync, spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IOS_PROJECT_DIR = path.join(__dirname, "..", "ios-project");
const BUNDLE_ID = "com.snapsweep.galleryseeder";

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: "inherit", ...opts });
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(" ")} failed (exit ${code})`));
    });
  });
}

function capture(cmd, args) {
  return execFileSync(cmd, args, { encoding: "utf8" });
}

async function resolveSimulator(udidArg) {
  const json = JSON.parse(capture("xcrun", ["simctl", "list", "devices", "booted", "-j"]));
  const booted = [];
  for (const [runtime, devices] of Object.entries(json.devices)) {
    for (const d of devices) {
      if (d.state === "Booted") booted.push({ ...d, runtime });
    }
  }

  if (udidArg) {
    const match = booted.find((d) => d.udid === udidArg);
    if (!match) {
      throw new Error(`Simulator ${udidArg} is not booted. Booted devices: ${booted.map((d) => `${d.name} (${d.udid})`).join(", ") || "(none)"}`);
    }
    return match;
  }

  if (booted.length === 0) {
    throw new Error("No booted iOS Simulator found. Open one first (Simulator.app or `xcrun simctl boot <udid>`).");
  }
  if (booted.length > 1) {
    throw new Error(
      `Multiple simulators are booted (${booted.map((d) => `${d.name} — ${d.udid}`).join(", ")}). Pass --udid <id> to pick one.`
    );
  }
  return booted[0];
}

export async function seedIOS({ manifestPath, udid: udidArg }) {
  const device = await resolveSimulator(udidArg);
  console.log(`[ios] using simulator ${device.name} (${device.udid})`);

  const template = await readFile(path.join(IOS_PROJECT_DIR, "project.yml.tmpl"), "utf8");
  const projectYml = template.replace("__SEED_MANIFEST_PATH__", manifestPath);
  await writeFile(path.join(IOS_PROJECT_DIR, "project.yml"), projectYml);

  console.log("[ios] generating Xcode project with xcodegen...");
  await run("xcodegen", ["generate", "--spec", "project.yml", "--project", "."], { cwd: IOS_PROJECT_DIR });

  console.log("[ios] granting Photos permission...");
  try {
    await run("xcrun", ["simctl", "privacy", device.udid, "grant", "photos-add", BUNDLE_ID]);
    await run("xcrun", ["simctl", "privacy", device.udid, "grant", "photos", BUNDLE_ID]);
  } catch {
    console.log("[ios] (permission pre-grant failed — will rely on the app already being trusted; rerun if the test fails on authorization)");
  }

  const derivedData = path.join(IOS_PROJECT_DIR, "DerivedData");
  const xcodeprojPath = path.join(IOS_PROJECT_DIR, "GallerySeeder.xcodeproj");
  const destination = `id=${device.udid}`;

  console.log("[ios] building...");
  await run("xcodebuild", [
    "build-for-testing",
    "-project", xcodeprojPath,
    "-scheme", "GallerySeeder",
    "-destination", destination,
    "-derivedDataPath", derivedData,
  ]);

  console.log("[ios] running seed test (this imports every photo — can take a minute or two)...");
  await run("xcodebuild", [
    "test-without-building",
    "-project", xcodeprojPath,
    "-scheme", "GallerySeeder",
    "-destination", destination,
    "-derivedDataPath", derivedData,
  ]);

  console.log("[ios] done. Open the Photos app in the simulator to see it.");
}
