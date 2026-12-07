# SApay iOS application shell

This folder packages the existing Arabic SApay web interface as an iOS app using Capacitor. It does not reimplement wallet or API logic.

## Requirements

- Node.js 22+ (matches `package.json`)
- macOS with Xcode 16+ for iOS builds (the cloud workflow uses a GitHub-hosted macOS runner)
- Active Apple Developer Program membership and App Store Connect access for device distribution through TestFlight

## Build the iOS project locally

```bash
cd "sapay-core 15/mobile"
npm ci
npm run cap:add:ios
npm run cap:sync
```

The committed lockfile makes dependency installation reproducible. `cap:sync` copies the existing SApay web assets from `../public`, builds the biometric bridge, syncs Capacitor, configures Face ID and iOS appearance, and generates/configures the app icon. The generated CocoaPods workspace (`ios/App/App.xcworkspace`) must be used for Xcode builds so the Capacitor framework is linked. API calls and authentication remain served by the existing backend. No secrets or real-money integrations are included in this app shell.

## Cloud build and TestFlight

The app has two cloud build paths. **Codemagic** uses the App Store Connect integration for automatic signing and produces a signed IPA artifact; its `codemagic.yaml` keeps TestFlight and App Store submission disabled. **GitHub Actions** runs `.github/workflows/ios-testflight.yml` manually, generates the same Capacitor iOS project, and produces a signed IPA artifact. Its `upload_to_testflight` input defaults to false; only an explicit true enables the separate TestFlight upload step. Both paths use Node.js 22 and `npm ci`, Bundle ID `Com.saadaligroup.sapay`, marketing version 1.0, and unique build numbers.

For GitHub Actions, configure the four signing secrets below to create the signed IPA artifact. The three App Store Connect API secrets are required only when `upload_to_testflight` is explicitly enabled. Codemagic uses its separate App Store Connect integration and does not read these GitHub secrets:

| Secret | Purpose |
|---|---|
| `IOS_DISTRIBUTION_CERTIFICATE_BASE64` | Base64-encoded Apple Distribution certificate exported as a password-protected `.p12` |
| `IOS_CERTIFICATE_PASSWORD` | Password used to export the `.p12` |
| `IOS_PROVISIONING_PROFILE_BASE64` | Base64-encoded App Store provisioning profile for `Com.saadaligroup.sapay` |
| `IOS_TEAM_ID` | Apple Developer Team ID |
| `APP_STORE_CONNECT_ISSUER_ID` | App Store Connect API issuer ID |
| `APP_STORE_CONNECT_API_KEY_ID` | App Store Connect API key ID |
| `APP_STORE_CONNECT_API_PRIVATE_KEY` | Contents of the App Store Connect API private key (`.p8`) |

Do not commit certificates, private keys, provisioning profiles, passwords, or API keys. Add them only under GitHub repository Settings → Secrets and variables → Actions. Never paste them into chat.

### Apple-side prerequisites

1. The Apple Developer Program membership must be active.
2. Register the explicit App ID / Bundle ID `Com.saadaligroup.sapay`.
3. Create the app record in App Store Connect using the same Bundle ID.
4. Create an Apple Distribution certificate and an App Store provisioning profile for that App ID.
5. Create an App Store Connect API key with the required app upload access and configure the secrets above.
6. Confirm the app's privacy disclosures, support URL, privacy policy URL, screenshots, review notes, and other metadata before App Store submission.

The GitHub workflow first checks that the Capacitor Bundle ID matches the registered app, then validates the four signing secrets, the usable Apple Distribution identity, and an unexpired provisioning profile matching both the Bundle ID and Team ID. It checks and parses the App Store Connect API credentials only when TestFlight upload is explicitly enabled. These credentials are not shared between GitHub Actions and Codemagic. Apple enrollment and signing requirements still apply.

## App identity

- App name: SApay
- Bundle ID: `Com.saadaligroup.sapay`
- SKU: `SAPAY-IOS-001`
- App Store Connect primary language: Arabic
- App Store Connect version record: 1.0
- Demo API only; no real-money transfers or live bank integrations.


### A4 print check (iPhone)

The iOS sync step installs a local Capacitor print bridge. It renders a one-page A4 PDF in memory and presents the system print sheet. It does not initiate network requests or change ledger entries. Run the configuration check with `node --test test/configure-ios-print.test.mjs` from this folder.

On an internal iPhone build, open a completed demo transfer from its receipt and from history, choose **معاينة A4** then **طباعة A4**, and cancel the system sheet. Confirm the same reference, recorded timestamp, and masked accounts are still shown. For a pending demo QR sale, open **معاينة ورقة QR بحجم A4** and **طباعة A4**. Check a physical A4 print from an AirPrint printer with A4 selected: logo, Arabic alignment, full reference, and QR legibility. Cancel printing and confirm the sale remains pending with unchanged balances. No production credentials or real funds are needed.
