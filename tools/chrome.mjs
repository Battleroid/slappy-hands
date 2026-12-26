// A headless Chrome with WebGPU, driven over its debugging port. No packages needed.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Stop } from './toolchain.mjs';

const PLACES = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  join(homedir(), 'AppData/Local/Google/Chrome/Application/chrome.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
];

const PROFILE = 'slappy-chrome-';

/** Opens Chrome with a fresh profile, gives `use` a function that opens pages, and always cleans up. */
export async function withChrome(use) {
  const path = PLACES.find((place) => place && existsSync(place));
  if (!path) throw new Stop('Cannot find Chrome. Set CHROME to its path.');
  await sweep();
  const profile = mkdtempSync(join(tmpdir(), PROFILE));
  const chrome = spawn(path, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--enable-unsafe-webgpu', '--force-device-scale-factor=1', '--window-size=1920,1080', '--mute-audio', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32' });
  const gone = new Promise((resolve) => chrome.once('exit', resolve));
  try {
    const socket = await connect(await debuggerAddress(chrome));
    return await use((address, options) => open(socket, address, options));
  } finally {
    end(chrome);
    await Promise.race([gone, wait(3000)]);
    await clear(profile);
  }
}

/**
 * Ends Chrome with all its helpers. Asked to close, it leaves some behind for up to 16 s, and they keep the
 * profile's files open and this script waiting. Nothing in the profile is worth saving.
 */
function end(chrome) {
  chrome.stderr.destroy();
  if (chrome.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' });
  else process.kill(-chrome.pid, 'SIGKILL');
}

/** Windows can hold on to files for a while after the program has ended. That says nothing about the run. */
async function clear(profile) {
  for (const end = Date.now() + 2000; ;) {
    try {
      return await rm(profile, { recursive: true, force: true });
    } catch (error) {
      if (Date.now() > end) return console.warn(`Chrome's temporary profile is still in use, a later run deletes it: ${error.message}`);
      await wait(250);
    }
  }
}

/** Deletes profiles that an earlier run had to leave. Younger ones may belong to a run that is still going. */
async function sweep() {
  for (const name of readdirSync(tmpdir()).filter((name) => name.startsWith(PROFILE))) {
    const path = join(tmpdir(), name);
    if (Date.now() - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > 3600_000) await rm(path, { recursive: true, force: true }).catch(() => {});
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function debuggerAddress(chrome) {
  return new Promise((resolve, reject) => {
    let text = '';
    chrome.stderr.on('data', (data) => {
      text += data;
      const found = /DevTools listening on (\S+)/.exec(text);
      if (found) resolve(found[1]);
    });
    chrome.once('error', reject);
    chrome.once('exit', (code) => reject(new Stop(`Chrome ended with code ${code}.\n${text}`)));
  });
}

async function connect(address) {
  const socket = new WebSocket(address);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Stop('Cannot talk to Chrome.'));
  });
  const waiting = new Map(), listeners = new Set();
  let next = 1;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const { resolve, reject } = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    } else for (const listener of listeners) listener(message);
  };
  return {
    listeners,
    send(method, params = {}, sessionId) {
      return new Promise((resolve, reject) => {
        waiting.set(next, { resolve, reject });
        socket.send(JSON.stringify({ id: next++, method, params, sessionId }));
      });
    },
  };
}

/**
 * A pointer lock that only the page believes in. Even without a window, Chrome on Windows would take the real cursor of
 * whoever is working at this PC, put it in the middle and hold it there.
 */
const FAKE_LOCK = `{
  let held = null;
  const tell = () => queueMicrotask(() => document.dispatchEvent(new Event('pointerlockchange')));
  Object.defineProperty(Document.prototype, 'pointerLockElement', { configurable: true, get: () => held });
  Element.prototype.requestPointerLock = async function () { held = this; tell(); };
  Document.prototype.exitPointerLock = () => { if (held) { held = null; tell(); } };
}`;

async function open(socket, address, { width = 1920, height = 1080, scale = 1, before = '' } = {}) {
  // Each in a window of its own: a page behind another one counts as hidden and may never draw again.
  const { targetId } = await socket.send('Target.createTarget', { url: 'about:blank', newWindow: true });
  const { sessionId } = await socket.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => socket.send(method, params, sessionId);
  /** Everything the page complained about: errors, warnings, failed requests. */
  const complaints = [];
  const listen = ({ method, params, sessionId: from }) => {
    if (from !== sessionId) return;
    if (method === 'Runtime.exceptionThrown') complaints.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(params.type)) complaints.push(params.args.map((a) => a.value ?? a.description).join(' '));
    if (method === 'Log.entryAdded' && ['error', 'warning'].includes(params.entry.level)) complaints.push(`${params.entry.text} ${params.entry.url ?? ''}`);
  };
  socket.listeners.add(listen);
  await Promise.all([send('Runtime.enable'), send('Log.enable'), send('Page.enable')]);
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_LOCK });
  if (before) await send('Page.addScriptToEvaluateOnNewDocument', { source: before });
  await send('Page.navigate', { url: address });
  const page = {
    send, complaints,
    async evaluate(expression) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    },
    /** Waits until `expression` is true in the page. */
    async until(expression, seconds = 60) {
      for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(50)) {
        if (await page.evaluate(expression).catch(() => false)) return;
      }
      throw new Stop(`${address}\nWaited ${seconds} s for: ${expression}\n${complaints.join('\n')}`);
    },
    async capture() {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      return Buffer.from(data, 'base64');
    },
    async close() {
      socket.listeners.delete(listen);
      await socket.send('Target.closeTarget', { targetId });
    },
  };
  return page;
}
