// Let the WebView and native controls follow the selected iOS appearance.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const storyboardPath = path.resolve('ios/App/App/Base.lproj/LaunchScreen.storyboard');
const plistPath = path.resolve('ios/App/App/Info.plist');

let storyboard = await readFile(storyboardPath, 'utf8');
storyboard = storyboard
  .replace(/ image="Splash"/g, '')
  .replace(/<color key="backgroundColor" red="0\.0392" green="0\.0392" blue="0\.0392" alpha="1" colorSpace="custom" customColorSpace="sRGB"\/>/g, '<color key="backgroundColor" systemColor="systemBackgroundColor"/>');
if (!storyboard.includes('systemColor="systemBackgroundColor"') || storyboard.includes('image="Splash"')) {
  throw new Error('LaunchScreen.storyboard has an unexpected layout; system appearance not applied.');
}
await writeFile(storyboardPath, storyboard, 'utf8');

const plist = await readFile(plistPath, 'utf8');
const updated = plist.replace(/[ \t]*<key>UIUserInterfaceStyle<\/key>\s*<string>(?:Dark|Light|Automatic)<\/string>\s*/g, '');
if (updated.includes('<key>UIUserInterfaceStyle</key>')) {
  throw new Error('Info.plist contains an unexpected UIUserInterfaceStyle value.');
}
if (updated !== plist) await writeFile(plistPath, updated, 'utf8');
console.log('Configured iOS launch and WebView to follow system appearance.');
