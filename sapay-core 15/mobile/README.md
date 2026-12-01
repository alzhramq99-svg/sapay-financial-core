# SApay iOS application shell

> These setup steps require the mobile-shell files and workflow from PR #83 to be merged first. This documentation PR alone does not add the mobile package or the workflow.

This folder packages the existing Arabic SApay web interface as an iOS app using Capacitor. It does not reimplement wallet or API logic.

## Requirements
- Node.js 20+
- macOS with Xcode 16+ for iOS builds (the cloud workflow uses a GitHub-hosted macOS runner)
- Active Apple Developer Program membership and App Store Connect access for device distribution through TestFlight

## Build the iOS project locally

```bash
cd "sapay-core 15/mobile"
npm install
npm run copy:web
npx cap add ios
npx cap sync ios
```

The web bundle is copied from `../public`; `runtime-config.js` points to the HTTPS demo API. Capacitor 8 uses Swift Package Manager for the iOS shell; open `ios/App/App.xcodeproj` in Xcode (the cloud workflow also builds this project). Do not use a CocoaPods workspace for this project. API calls and authentication remain served by the existing backend. No secrets or real-money integrations are included in this app shell.

## Cloud build and TestFlight

The workflow is `.github/workflows/ios-testflight.yml` and is manually dispatched from GitHub Actions. It runs on a GitHub-hosted macOS runner, generates the Capacitor iOS project, archives and exports an App Store IPA, stores the IPA as a short-lived workflow artifact. TestFlight upload is opt-in: set `upload_to_testflight` to `true`; its default is `false`.

Before running the workflow, configure these GitHub Actions repository secrets:

| Secret | Purpose |
|---|---|
| `IOS_DISTRIBUTION_CERTIFICATE_BASE64` | Base64-encoded Apple Distribution certificate exported as a password-protected `.p12` |
| `IOS_CERTIFICATE_PASSWORD` | Password used to export the `.p12` |
| `IOS_PROVISIONING_PROFILE_BASE64` | Base64-encoded App Store provisioning profile for the Bundle ID registered with Apple; project currently uses `Com.saadaligroup.sapay`, while the workflow currently hard-codes lowercase `com.saadaligroup.sapay` (resolve this mismatch against Apple's registered ID before signing) |
| `IOS_TEAM_ID` | Apple Developer Team ID |
| `APP_STORE_CONNECT_ISSUER_ID` | App Store Connect API issuer ID |
| `APP_STORE_CONNECT_API_KEY_ID` | App Store Connect API key ID |
| `APP_STORE_CONNECT_API_PRIVATE_KEY` | Contents of the App Store Connect API private key (.p8) |

Do not commit certificates, private keys, provisioning profiles, passwords, or API keys. Add them only under GitHub repository Settings → Secrets and variables → Actions. Never paste them into chat.

### Apple-side prerequisites

1. The Apple Developer Program membership must be active.
2. Verify the exact App ID / Bundle ID registered with Apple. The project currently uses `Com.saadaligroup.sapay` while the workflow currently hard-codes lowercase `com.saadaligroup.sapay`; do not sign until both use the verified Apple value.
3. Create the app record in App Store Connect using the same Bundle ID.
4. Create an Apple Distribution certificate and an App Store provisioning profile for that App ID.
5. Create an App Store Connect API key with the required app upload access and configure the secrets above.
6. Confirm the app's privacy disclosures, support URL, privacy policy URL, screenshots, review notes, and other metadata before submission.

The workflow does not bypass Apple's enrollment or signing requirements. The owner reported that membership is active, but team and App Store Connect access remain unverified. A signed IPA and TestFlight upload still require matching Apple-side records and configured secrets.

## App identity

- App name: SApay
- Bundle ID: `Com.saadaligroup.sapay`
- SKU: `SAPAY-IOS-001`
- Demo API only; no real-money transfers or live bank integrations.
## Signing preflight safeguards

The workflow initially checks the four signing secrets and validates the provisioning profile against the workflow's hard-coded lowercase Bundle ID and Team ID. When upload is enabled, it parses the API private key; issuer ID and key ID are passed to the upload action without an early presence check. TestFlight upload requires `upload_to_testflight=true` (default: `false`). Resolve the project/workflow Bundle ID mismatch against Apple's registered value before signing. The mobile package currently has no committed npm lockfile, so the workflow intentionally uses `npm install` rather than `npm ci`.
