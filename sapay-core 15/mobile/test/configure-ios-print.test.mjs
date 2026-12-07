import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/configure-ios-print.mjs', import.meta.url));

test('Capacitor storyboard and AppDelegate receive the print bridge once', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'sapay-print-config-'));
  try {
    const app = join(cwd, 'ios/App/App');
    mkdirSync(join(app, 'Base.lproj'), { recursive: true });
    const view = join(app, 'Base.lproj/Main.storyboard');
    const delegate = join(app, 'AppDelegate.swift');
    const original = 'import UIKit\nclass AppDelegate: UIResponder {}\n';
    writeFileSync(view, '<document><viewController id="mock" customClass="CAPBridgeViewController" customModule="Capacitor" sceneMemberID="viewController"/></document>');
    writeFileSync(delegate, original);
    const run = () => execFileSync(process.execPath, [script], { cwd });
    run();
    const configuredView = readFileSync(view, 'utf8');
    const configuredDelegate = readFileSync(delegate, 'utf8');
    assert.match(configuredView, /customClass="SapayPrintViewController" customModule="App" customModuleProvider="target"/);
    assert.ok(configuredDelegate.startsWith(original));
    assert.match(configuredDelegate, /registerPluginInstance\(SapayPrintPlugin\(\)\)/);
    assert.match(configuredDelegate, /pluginMethods: \[CAPPluginMethod\]/);
    assert.match(configuredDelegate, /guard let method = CAPPluginMethod\(name: "printA4"/);
    assert.match(configuredDelegate, /return \[method\]/);
    assert.match(configuredDelegate, /595\.28, height: 841\.89/);
    run();
    assert.equal(readFileSync(view, 'utf8'), configuredView);
    assert.equal(readFileSync(delegate, 'utf8'), configuredDelegate);
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
});
