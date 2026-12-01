import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, '..');
const webRoot = path.resolve(mobileRoot, '..', 'public');
const output = path.join(mobileRoot, 'www');
const defaultApiBase = 'https://sapay-api.onrender.com';

let sourceRuntimeConfig = '';
try {
  sourceRuntimeConfig = await readFile(path.join(webRoot, 'runtime-config.js'), 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const configuredInSource = sourceRuntimeConfig.match(/apiBaseUrl\\s*:\\s*(['"])(https:\\/\\/[^'"]+)\\1/);
const apiBase = String(process.env.SAPAY_API_BASE_URL || configuredInSource?.[2] || defaultApiBase).trim();
let apiUrl;
try {
  apiUrl = new URL(apiBase);
} catch {
  throw new Error('Set SAPAY_API_BASE_URL to a valid HTTPS API origin before packaging the native app');
}
if (apiUrl.protocol !== 'https:' || !apiUrl.hostname || apiUrl.username || apiUrl.password || apiUrl.pathname !== '/' || apiUrl.search || apiUrl.hash) {
  throw new Error('The native app API base must be an HTTPS origin without credentials, path, query, or fragment');
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(webRoot, output, { recursive: true });

const indexPath = path.join(output, 'index.html');
let indexHtml = await readFile(indexPath, 'utf8');
if (!/<script\\b[^>]*src=["'][^"']*app\\.js["'][^>]*>/i.test(indexHtml)) {
  throw new Error('The copied web index must load app.js before it can be packaged for Capacitor');
}
if (!/<script\\b[^>]*src=["'][^"']*runtime-config\\.js["'][^>]*>/i.test(indexHtml)) {
  indexHtml = indexHtml.replace(/(<script\\b[^>]*src=["'][^"']*app\\.js["'][^>]*>)/i, '<script src="/runtime-config.js"></script>\\n  $1');
  await writeFile(indexPath, indexHtml);
}
const runtimeConfig = `window.SAPAY_CONFIG = Object.freeze({ apiBaseUrl: ${JSON.stringify(apiUrl.origin)} });\\n`;
await writeFile(path.join(output, 'runtime-config.js'), runtimeConfig);
console.log(`Copied SApay web assets to ${output}; native API origin: ${apiUrl.origin}`);
