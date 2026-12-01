import { AccessControl, NativeBiometric } from '@capgo/capacitor-native-biometric';
import { Capacitor } from '@capacitor/core';
import { createBiometricBridge } from './biometric-core';

// The bridge logic and its security notes live in biometric-core.ts. Its SERVER
// key must match biometricServer in the web UI (public/app.js, ported in PR #81).
(window as any).SApayBiometric = createBiometricBridge(
  NativeBiometric,
  Capacitor.isNativePlatform(),
  AccessControl.BIOMETRY_CURRENT_SET,
);
