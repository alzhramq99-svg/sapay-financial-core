import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'Com.saadaligroup.sapay',
  appName: 'SApay',
  webDir: 'www',
  android: {
    backgroundColor: '#0A0A0A',
  },
  ios: {
    contentInset: 'automatic',
    preferredContentMode: 'mobile',
  },
};

export default config;
