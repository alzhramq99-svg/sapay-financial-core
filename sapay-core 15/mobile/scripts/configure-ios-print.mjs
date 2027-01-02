import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const storyboard = resolve('ios/App/App/Base.lproj/Main.storyboard');
const appDelegate = resolve('ios/App/App/AppDelegate.swift');
const source = readFileSync(new URL('../src/SapayPrint.swift', import.meta.url), 'utf8').trim();
const begin = '// BEGIN SAPAY GENERATED PRINT';
const end = '// END SAPAY GENERATED PRINT';
const view = readFileSync(storyboard, 'utf8');
const existing = view.match(/<viewController\b[^>]*\bcustomClass="(?:CAPBridgeViewController|SapayPrintViewController)"[^>]*>/g);
if (existing?.length !== 1) throw new Error('Expected one Capacitor bridge view controller');
const replacement = existing[0]
  .replace(/customClass="[^"]+"/, 'customClass="SapayPrintViewController"')
  .replace(/\s+customModule(?:Provider)?="[^"]+"/g, '')
  .replace('customClass="SapayPrintViewController"', 'customClass="SapayPrintViewController" customModule="App" customModuleProvider="target"');
const delegate = readFileSync(appDelegate, 'utf8');
const start = delegate.indexOf(begin), stop = delegate.indexOf(end);
if ((start < 0) !== (stop < 0) || (start >= 0 && start >= stop)) throw new Error('Invalid print source markers');
const block = begin + '\n' + source + '\n' + end;
const merged = start < 0 ? delegate.trimEnd() + '\n\n' + block + '\n'
  : delegate.slice(0, start) + block + delegate.slice(stop + end.length);
// AppDelegate is already in the App target, in both Capacitor iOS templates.
if (merged !== delegate) writeFileSync(appDelegate, merged);
const storyboardText = view.replace(existing[0], replacement);
if (storyboardText !== view) writeFileSync(storyboard, storyboardText);
