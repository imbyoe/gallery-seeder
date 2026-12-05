// Pushes the generated photo set into a booted Android emulator: named albums land in
// /sdcard/Pictures/<Album>, the "no album" pool lands in /sdcard/DCIM/Camera (so it reads
// as the phone's own camera roll). Android's gallery apps bucket photos by folder, so no
// extra API calls are needed to create "albums" — just the right directory layout. Each
// file gets the manifest's randomized date written into its EXIF (see withExifDate), and a
// media-scanner broadcast is fired per file so the gallery picks everything up without a reboot.

import { spawn, execFileSync } from "node:child_process";
import { mkdir, writeFile, readFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

function resolveAdb() {
  const home = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (home) {
    const candidate = path.join(home, "platform-tools", "adb");
    try {
      execFileSync(candidate, ["version"], { stdio: "ignore" });
      return candidate;
    } catch {
      // fall through
    }
  }
  try {
    execFileSync("adb", ["version"], { stdio: "ignore" });
    return "adb";
  } catch {
    throw new Error(
      "Couldn't find adb. Set ANDROID_HOME or add platform-tools to PATH."
    );
  }
}

function run(adb, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(adb, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`adb ${args.join(" ")} failed (${code}): ${stderr || stdout}`));
    });
  });
}

async function pickDevice(adb, serial) {
  const out = await run(adb, ["devices"]);
  const lines = out
    .split("\n")
    .slice(1)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.split(/\s+/));
  const devices = lines.filter(([, state]) => state === "device");

  if (serial) {
    if (!devices.some(([id]) => id === serial)) {
      throw new Error(`Device "${serial}" not found among connected devices: ${devices.map((d) => d[0]).join(", ") || "(none)"}`);
    }
    return serial;
  }

  if (devices.length === 0) {
    throw new Error(
      "No running Android emulator/device found. Start one first, e.g.:\n" +
        `  $ANDROID_HOME/emulator/emulator -avd Pixel_10_Pro`
    );
  }
  if (devices.length > 1) {
    throw new Error(
      `Multiple devices connected (${devices.map((d) => d[0]).join(", ")}). Pass --serial <id> to pick one.`
    );
  }
  return devices[0][0];
}

function androidTimestamp(unixSeconds) {
  const d = new Date(unixSeconds * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  // touch -t [[CC]YY]MMDDhhmm[.ss]
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `${pad(d.getHours())}${pad(d.getMinutes())}.${pad(d.getSeconds())}`
  );
}

// MediaStore reads DATE_TAKEN only from EXIF (mtime is ignored), and Picsum JPEGs have no
// EXIF, so gallery apps showed 1970. Inject a minimal APP1 with DateTimeOriginal (UTC) +
// OffsetTimeOriginal "+00:00" so it renders in the device's local time.
export function withExifDate(jpeg, unixSeconds) {
  const date = new Date(unixSeconds * 1000).toISOString().slice(0, 19).replace(/-/g, ":").replace("T", " ");
  const tiff = Buffer.alloc(83);
  tiff.write("MM\0\x2A", 0, "latin1");
  tiff.writeUInt32BE(8, 4); // IFD0 offset
  tiff.writeUInt16BE(1, 8); // IFD0: 1 entry
  tiff.writeUInt16BE(0x8769, 10); tiff.writeUInt16BE(4, 12); tiff.writeUInt32BE(1, 14); tiff.writeUInt32BE(26, 18); // ExifIFD pointer
  tiff.writeUInt16BE(2, 26); // Exif IFD: 2 entries
  tiff.writeUInt16BE(0x9003, 28); tiff.writeUInt16BE(2, 30); tiff.writeUInt32BE(20, 32); tiff.writeUInt32BE(56, 36); // DateTimeOriginal
  tiff.writeUInt16BE(0x9011, 40); tiff.writeUInt16BE(2, 42); tiff.writeUInt32BE(7, 44); tiff.writeUInt32BE(76, 48); // OffsetTimeOriginal
  tiff.write(date, 56, "latin1");
  tiff.write("+00:00", 76, "latin1");
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const app1 = Buffer.alloc(4);
  app1.writeUInt16BE(0xffe1, 0);
  app1.writeUInt16BE(payload.length + 2, 2);
  // keep a leading JFIF APP0 first, as the JFIF spec expects
  const at = jpeg[2] === 0xff && jpeg[3] === 0xe0 ? 4 + jpeg.readUInt16BE(4) : 2;
  return Buffer.concat([jpeg.subarray(0, at), app1, payload, jpeg.subarray(at)]);
}

export async function seedAndroid({ manifest, photosDir, serial }) {
  const adb = resolveAdb();
  const device = await pickDevice(adb, serial);
  console.log(`[android] using device ${device}`);

  const adbArgs = ["-s", device];
  const adbRun = (args) => run(adb, [...adbArgs, ...args]);

  // Stage a local mirror of the remote layout so each bucket can be pushed in one go.
  const stagingRoot = await mkdtempStaging();
  const cameraDir = path.join(stagingRoot, "dcim", "Camera");
  const picturesDir = path.join(stagingRoot, "pictures");
  await mkdir(cameraDir, { recursive: true });
  await mkdir(picturesDir, { recursive: true });

  const remoteFiles = []; // { remotePath, timestamp }

  for (const entry of manifest.photos) {
    const src = path.join(photosDir, entry.file);
    if (entry.album) {
      const albumDir = path.join(picturesDir, entry.album);
      await mkdir(albumDir, { recursive: true });
      await writeFile(path.join(albumDir, entry.file), withExifDate(await readFile(src), entry.timestamp));
      remoteFiles.push({ remotePath: `/sdcard/Pictures/${entry.album}/${entry.file}`, timestamp: entry.timestamp });
    } else {
      await writeFile(path.join(cameraDir, entry.file), withExifDate(await readFile(src), entry.timestamp));
      remoteFiles.push({ remotePath: `/sdcard/DCIM/Camera/${entry.file}`, timestamp: entry.timestamp });
    }
  }

  console.log(`[android] pushing ${remoteFiles.length} photos...`);
  await adbRun(["shell", "mkdir", "-p", "/sdcard/DCIM/Camera", "/sdcard/Pictures"]);
  await adbRun(["push", `${cameraDir}/.`, "/sdcard/DCIM/Camera"]);
  await adbRun(["push", `${picturesDir}/.`, "/sdcard/Pictures"]);

  console.log(`[android] setting capture dates and rescanning media store...`);
  const script = remoteFiles
    .map(
      ({ remotePath, timestamp }) =>
        `touch -t ${androidTimestamp(timestamp)} '${remotePath}' && ` +
        `am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file://'${remotePath}' >/dev/null`
    )
    .join("\n");
  const remoteScript = "/data/local/tmp/gallery_seeder_seed.sh";
  const localScript = path.join(stagingRoot, "seed.sh");
  await writeFile(localScript, script);
  await adbRun(["push", localScript, remoteScript]);
  await adbRun(["shell", "sh", remoteScript]);
  await adbRun(["shell", "rm", remoteScript]);

  await rm(stagingRoot, { recursive: true, force: true });

  console.log(
    `[android] done. ${manifest.photos.length} photos seeded (` +
      `${manifest.photos.filter((p) => !p.album).length} in Camera, ` +
      `${new Set(manifest.photos.filter((p) => p.album).map((p) => p.album)).size} albums).`
  );
  console.log("[android] if the gallery app doesn't show new photos immediately, reopen it or reboot the emulator.");
}

async function mkdtempStaging() {
  const dir = path.join(os.tmpdir(), "gallery-seeder-android-");
  const fs = await import("node:fs/promises");
  return fs.mkdtemp(dir);
}
