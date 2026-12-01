import { cp, mkdir, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, '..');
const webRoot = path.resolve(mobileRoot, '..', 'public');
const output = path.join(mobileRoot, 'www');

// A native WebView has no local Nest API. Refuse to package the relative-URL
// fallback unless the web bundle explicitly points to the deployed HTTPS API.
const runtimeConfig = await readFile(path.join(webRoot, 'runtime-config.js'), 'utf8');
const apiBase = runtimeConfig.match(/apiBaseUrl\\s*:\\s*(['"])(https:\\/\\/[^'"]+)\\1/);
if (!apiBase) throw new Error('public/runtime-config.js must define an HTTPS apiBaseUrl for the native app');
const apiUrl = new URL(apiBase[2]);
if (apiUrl.protocol !== 'https:' || !apiUrl.hostname || apiUrl.username || apiUrl.password) {
  throw new Error('The native app API base must be a public HTTPS URL without credentials');
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(webRoot, output, { recursive: true });
console.log(`Copied SApay web assets from ${webRoot} to ${output}; API origin: ${apiUrl.origin}`);
