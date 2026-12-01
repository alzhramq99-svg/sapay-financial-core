import fs from 'node:fs';
import path from 'node:path';

const required = ['ANDROID_KEYSTORE_BASE64', 'ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS', 'ANDROID_KEY_PASSWORD'];
for (const name of required) {
  if (!process.env[name]) throw new Error(`Missing required GitHub Actions secret: ${name}`);
}

const dir = path.resolve('android/app');
const gradleFile = path.join(dir, 'build.gradle');
let gradle = fs.readFileSync(gradleFile, 'utf8');

// Validate the generated Gradle structure before creating any signing material.
if (!gradle.includes('signingConfigs.debug')) throw new Error('Unexpected generated Android Gradle layout; refuse to modify signing');
if (!gradle.includes('    buildTypes {')) throw new Error('Expected buildTypes section not found');
if (gradle.includes('signingConfigs.release')) throw new Error('Release signing is already configured; refusing to add it twice');

const keystoreBytes = Buffer.from(process.env.ANDROID_KEYSTORE_BASE64, 'base64');
if (keystoreBytes.length < 100) throw new Error('Invalid Android keystore');
const keystore = path.join(dir, 'sapay-upload.jks');
let createdKeystore = false;

if (!/^[A-Za-z0-9._-]+$/.test(process.env.ANDROID_KEY_ALIAS)) throw new Error('ANDROID_KEY_ALIAS contains unsupported characters');
const signing = `    signingConfigs {
        release {
            storeFile file('sapay-upload.jks')
            storePassword System.getenv('ANDROID_KEYSTORE_PASSWORD')
            keyAlias '${process.env.ANDROID_KEY_ALIAS}'
            keyPassword System.getenv('ANDROID_KEY_PASSWORD')
        }
    }
`;

try {
  fs.writeFileSync(keystore, keystoreBytes, { mode: 0o600, flag: 'wx' });
  createdKeystore = true;
  gradle = gradle.replace('    buildTypes {', () => signing + '    buildTypes {');
  gradle = gradle.replace('signingConfig signingConfigs.debug', 'signingConfig signingConfigs.release');
  fs.writeFileSync(gradleFile, gradle, { mode: 0o600 });
  console.log('Configured ephemeral release signing; passwords are read from environment and are not written to files.');
} catch (error) {
  if (createdKeystore) fs.rmSync(keystore, { force: true });
  throw error;
}
