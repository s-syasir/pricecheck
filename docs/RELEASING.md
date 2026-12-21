# Releasing

## Cutting a version

1. Bump `expo.version` and `expo.android.versionCode` in `app/app.json` (versionCode always goes up by one).
2. Add `fastlane/metadata/android/en-US/changelogs/<versionCode>.txt` (under 500 characters).
3. Build: `bash scripts/release.sh`. It runs the checks, builds arm64-v8a and x86_64 into `apk/pricecheck-v<version>.apk`, verifies the signature and prints the SHA-256 plus the `gh release create` command.
4. Commit, tag `v<version>`, push the tag, then run the printed command.

## Signing

Releases are signed with the maintainer's Android debug keystore, so they install over the builds already on the maintainer's phone without wiping app data. Every APK from this repo's Releases carries this certificate:

```
SHA-256: 1a:75:1e:06:ba:a3:5b:b5:03:40:de:a9:ea:84:71:3d:f0:43:ac:78:c5:ec:5d:8c:18:67:10:40:34:55:65:98
```

Building it yourself signs with your own debug key, which Android treats as a different app: uninstall a Releases build before installing your own.

## Screenshots

`scripts/screenshots.sh` drives an emulator or phone that already has the app installed and a ZIP set, and saves the store and README screenshots to `fastlane/metadata/android/en-US/images/phoneScreenshots/`. It never starts an emulator itself.

## Stores

Only GitHub Releases. The fastlane metadata is there so GitHub and APK tools show a proper title, description and screenshots.
