import XCTest
import Photos

final class SeedTests: XCTestCase {

    private struct Entry: Decodable {
        let file: String
        let album: String?
        let timestamp: TimeInterval
    }

    private struct Manifest: Decodable {
        let generatedAt: String
        let photos: [Entry]
    }

    func testSeedGallery() throws {
        guard let manifestPath = ProcessInfo.processInfo.environment["SEED_MANIFEST_PATH"], !manifestPath.isEmpty else {
            XCTFail("SEED_MANIFEST_PATH env var not set")
            return
        }

        let manifestURL = URL(fileURLWithPath: manifestPath)
        let data = try Data(contentsOf: manifestURL)
        let manifest = try JSONDecoder().decode(Manifest.self, from: data)
        let entries = manifest.photos
        XCTAssertFalse(entries.isEmpty, "Manifest has no photos")

        let photosDir = manifestURL.deletingLastPathComponent().appendingPathComponent("photos")

        let status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
        XCTAssertTrue(
            status == .authorized || status == .limited,
            "Photos add permission not granted (status: \(status.rawValue)). " +
            "Grant it first: xcrun simctl privacy <udid> grant photos-add com.snapsweep.galleryseeder"
        )

        var albumCollections: [String: PHAssetCollection] = [:]
        let albumNames = Set(entries.compactMap { $0.album })

        for name in albumNames {
            if let existing = fetchAlbum(named: name) {
                albumCollections[name] = existing
                continue
            }
            var placeholder: PHObjectPlaceholder?
            try PHPhotoLibrary.shared().performChangesAndWait {
                let req = PHAssetCollectionChangeRequest.creationRequestForAssetCollection(withTitle: name)
                placeholder = req.placeholderForCreatedAssetCollection
            }
            guard let localId = placeholder?.localIdentifier else { continue }
            let result = PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [localId], options: nil)
            albumCollections[name] = result.firstObject
        }

        for (index, entry) in entries.enumerated() {
            let fileURL = photosDir.appendingPathComponent(entry.file)
            try PHPhotoLibrary.shared().performChangesAndWait {
                let creationRequest = PHAssetCreationRequest.forAsset()
                creationRequest.addResource(with: .photo, fileURL: fileURL, options: nil)
                creationRequest.creationDate = Date(timeIntervalSince1970: entry.timestamp)

                if let albumName = entry.album,
                   let collection = albumCollections[albumName],
                   let albumRequest = PHAssetCollectionChangeRequest(for: collection),
                   let assetPlaceholder = creationRequest.placeholderForCreatedAsset {
                    albumRequest.addAssets([assetPlaceholder] as NSArray)
                }
            }
            if (index + 1) % 20 == 0 || index == entries.count - 1 {
                print("[seed] \(index + 1)/\(entries.count)")
            }
        }
    }

    private func fetchAlbum(named name: String) -> PHAssetCollection? {
        let options = PHFetchOptions()
        options.predicate = NSPredicate(format: "title = %@", name)
        let result = PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: options)
        return result.firstObject
    }
}
