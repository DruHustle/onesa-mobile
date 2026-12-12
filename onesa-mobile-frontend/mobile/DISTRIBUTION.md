# Native app downloads

The website displays two platform entries in `onesa-mobile-frontend/web/src/app-store-listings.ts`. An unpublished entry has no URL. After verification, set its visible channel label and its HTTPS destination together. An Android APK entry uses **Download preview · 64-bit APK**. An Apple public beta uses **TestFlight beta**. Google Play and App Store listings may be used after the product listing is published.

## Android preview

The **Android preview APK** workflow compiles the release variant with `-PonesaLabPreview=true`, which keeps the lab identity `eu.onesa.mobile.preview` beside the store app `eu.onesa.mobile`. JavaScript is bundled inside the package. The APK supports ARM64 Android phones and 64-bit x86 Android devices. The build uses `EXPO_PUBLIC_API_BASE_URL=https://mobile.onesa.eu/api`. Service availability is separate from installing the app.

On changes to the packager or workflow, CI signs the release variant with a disposable certificate, verifies the APK, installs it on a stock Android emulator and exercises account and guest entry. The pull-request job retains the exact installed APK for one day as a qualification artifact. Its certificate is disposable and its signature cannot update the owner's distributed application. The private key is discarded. Select this artifact for clean internal qualification installs. Owner-signed distribution uses the separate publication workflow below.

For owner distribution, configure the `android-distribution` GitHub environment on this repository using the existing product signing identity. Use the owner's secure secret manager and GitHub Settings. Keep private materials out of Git and release assets.

| Setting | Value |
| --- | --- |
| Secret `ANDROID_RELEASE_KEYSTORE_BASE64` | Base64 of the product's distribution keystore |
| Secret `ANDROID_RELEASE_STORE_PASSWORD` | Keystore password |
| Secret `ANDROID_RELEASE_KEY_PASSWORD` | Signing key password |
| Variable `ANDROID_RELEASE_ALIAS` | The product's key alias |
| Variable `ANDROID_RELEASE_CERT_SHA256` | SHA-256 of the trusted distribution certificate, verified independently from the keystore |

Run **Android preview APK** from `main` with **publish** selected. The workflow verifies the signed package against the pinned certificate, creates a versioned GitHub prerelease with `OnesaMobilePreview-64bit.apk` and a public receipt, downloads the APK from its public link, and verifies that the bytes and signer match. A retry keeps the existing release intact. Increase the app's Android version code for later releases.

Copy the verified asset URL from the workflow summary to the website configuration and publish the web change through its ordinary release. Android may ask the user to allow installation from the current browser. The package manager requires the same signing identity for later updates. The receipt contains the package version, APK SHA-256 and certificate SHA-256.

## Apple distribution

Both iPhone and iPad use the permanent store bundle ID `eu.onesa.mobile`, display name **Onesa Mobile** and scheme `OnesaMobilePreview`. Internal TestFlight and Google Play releases go through [the internal store pipeline](../../docs/MOBILE-INTERNAL-RELEASE.md). An Apple Developer Program team must own the App ID and App Store Connect record. On an enrolled Mac with the matching Apple Distribution identity and App Store provisioning profile, install the locked dependencies and pods, open the workspace, select the product team, and archive the Release scheme for a generic iOS device.

In Xcode Organizer, validate and upload the device archive to App Store Connect. For an external beta, complete TestFlight review as required, enable the public invitation and confirm the link offers this app to an eligible iPhone or iPad. Enter that verified TestFlight URL in the iOS website record. A published App Store product URL may replace it. The simulator compile is independent of device signing and distribution.

[Android signing verification](https://developer.android.com/tools/apksigner) · [Apple beta and release distribution](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases)
