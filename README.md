# Gallery seeder

Fills the iOS Simulator or Android emulator photo library with sample photos and albums,
spread across realistic dates, so promo screenshots don't show an empty gallery.

## Usage

```sh
# both platforms, default ~180 photos across "Screenshots, WhatsApp Images, Trip 2025, Family, Pets"
npm run seed -- --platform both

# just one platform
npm run seed -- --platform ios
npm run seed -- --platform android

# custom count / albums
npm run seed -- --platform both --count 300 --albums "Screenshots,Japan Trip,Concert,Dog"

# reuse the last downloaded photo set instead of re-fetching from Picsum
npm run seed -- --platform ios --skip-fetch
```

For iOS you need a booted Simulator (open Simulator.app or run `xcrun simctl boot <udid>`),
Xcode, and `xcodegen` (`brew install xcodegen`).

For Android you need a running emulator or device (`$ANDROID_HOME/emulator/emulator -avd <name>`),
plus `adb` on your PATH or `ANDROID_HOME` set.

If more than one simulator or device is running, pass `--udid <id>` or `--serial <id>`.

## How it works

1. It downloads stock photos from [Lorem Picsum](https://picsum.photos) (free, Unsplash
   licensed) and writes `output/manifest.json`. Each photo goes either into the loose
   camera roll pool or into a named album, and gets a random "date taken" from the last
   ~18 months.
2. On Android, it pushes the files with `adb`: loose photos to `/sdcard/DCIM/Camera` and
   album photos to `/sdcard/Pictures/<Album>`, since Android gallery apps group photos by
   folder. It writes each photo's assigned date into its EXIF `DateTimeOriginal` (MediaStore
   reads "date taken" only from EXIF), sets the file's mtime to match, and triggers a media scan.
3. On iOS, `simctl` can't create custom albums, so the script generates a throwaway Xcode
   project in `ios-project/` with `xcodegen`. Its PhotoKit XCTest
   (`GallerySeederTests/SeedTests.swift`) imports each photo, sets `creationDate`, and adds
   it to a `PHAssetCollection`. The test runs with `xcodebuild test` against the booted
   simulator.

Re-running adds photos and albums on top of what's already there. To start clean, erase
the device first (Simulator: Device > Erase All Content and Settings; Android: wipe data
from the AVD manager).

`output/` and the generated `ios-project/GallerySeeder.xcodeproj`, `project.yml`, and
`DerivedData` are gitignored. This is a local dev tool and none of it ships.
