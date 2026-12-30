#!/usr/bin/env node
// Recon harness: launches its own Chrome (headless), loads the probe extension via
// CDP Extensions.loadUnpacked (Chrome 159 dropped --load-extension), and reports:
//   1. whether DevTools breakpoints attach inside extension-script URLs
//   2. what a live Twitch tab actually calls to get its HLS playlists
//   3. the text of Twitch's player Worker blob, so we know where the MSE fetch lives
//
// Usage: node recon/harness.mjs [--twitch-channel=lirik] [--seconds=25]

import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? true];
}));
const CHANNEL = args['twitch-channel'] ?? 'lirik';
const SECONDS = Number(args.seconds ?? 25);
const PORT = Number(args.port ?? 9411);
const OUT = resolve(args.out ?? 'recon/out');
const CHROME = args.chrome ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

await mkdir(OUT, { recursive: true });

const profile = await mkdtemp(join(tmpdir(), 'lr-prof-'));
const chrome = spawn(CHROME, [
  `--user-data-dir=${profile}`,
  `--remote-debugging-port=${PORT}`,
  '--enable-unsafe-extension-debugging',
  '--disable-features=DisableLoadExtensionCommandLineSwitch',
  '--no-first-run', '--no-default-browser-check', '--mute-audio',
  '--headless=new',
  'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });
let chromeLog = '';
chrome.stdout.on('data', (d) => (chromeLog += d));
chrome.stderr.on('data', (d) => (chromeLog += d));

async function browserWs() {
  for (let i = 0; i < 60; i++) {
    try {
      const v = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
      if (v.webSocketDebuggerUrl) return v;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`chrome never listened on ${PORT}\n${chromeLog}`);
}

function client(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) pending.get(m.id)(m);
    else for (const l of listeners) l(m);
  });
  const ready = new Promise((r) => ws.addEventListener('open', r, { once: true }));
  const send = (method, params = {}) => new Promise((res) => {
    const i = ++id;
    pending.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const on = (fn) => listeners.add(fn);
  return { ws, ready, send, on, close: () => ws.close() };
}

const report = { extension: {}, twitch: {} };
try {
  const v = await browserWs();
  console.log('chrome', v.Browser, 'extension-debugging:', v['Protocol-Version']);
  const b = client(v.webSocketDebuggerUrl);
  await b.ready;

  // --- 1. extension load + breakpoint attach inside extension scripts ----------
  const extPath = resolve('recon/probe-ext');
  const load = await b.send('Extensions.loadUnpacked', { path: extPath.replaceAll('/', '\\') });
  let extId = load.result?.id;
  if (!extId && load.error) {
    // Older/newer signature: {path} vs {path, id}? Report and fall back to --load-extension.
    console.log('loadUnpacked error', JSON.stringify(load.error));
  }
  report.extension.loaded = extId ?? null;
  console.log('extension id', extId);

  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(`chrome-extension://${extId}/test.html`)}`, { method: 'PUT' })).json();
  const p = client(t.webSocketDebuggerUrl);
  await p.ready;
  await p.send('Page.enable');
  await p.send('Debugger.enable');
  const paused = [];
  p.on((m) => { if (m.method === 'Debugger.paused') paused.push(m.params.callFrames?.[0]?.location ?? m.params.reason); });
  const bp = await p.send('Debugger.setBreakpointByUrl', { lineNumber: 1, urlRegex: 'chrome-extension://.*/us\\.js' });
  report.extension.breakpointLocations = bp.result?.locations ?? bp.error ?? null;
  await p.send('Page.reload', { ignoreCache: true });
  await new Promise((r) => setTimeout(r, 1500));
  report.extension.paused = paused;
  console.log('breakpoint in extension script ->', JSON.stringify({ locs: report.extension.breakpointLocations, paused }));
  p.close();

  // --- 2/3. live Twitch tab: what does it fetch, what does its worker get -------
  const probeSrc = await (await import('node:fs/promises')).readFile('recon/probe-ext/probe.js', 'utf8');
  const tw = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(`https://www.twitch.tv/${CHANNEL}`)}`, { method: 'PUT' })).json();
  const tp = client(tw.webSocketDebuggerUrl);
  await tp.ready;
  await tp.send('Runtime.enable');
  await tp.send('Page.enable');
  await tp.send('Page.addScriptToEvaluateOnNewDocument', { source: probeSrc, worldName: '' });
  await tp.send('Page.reload', { ignoreCache: true });

  const logs = [];
  tp.on((m) => {
    if (m.method === 'Runtime.consoleAPICalled') {
      const text = (m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ');
      if (text.startsWith('[probe]')) logs.push(text);
    }
  });
  await new Promise((r) => setTimeout(r, SECONDS * 1000));
  const dump = await tp.send('Runtime.evaluate', {
    expression: 'JSON.stringify(window.__probeReport ? window.__probeReport() : null)',
    returnByValue: true,
  });
  report.twitch = { logs, dump: dump.result?.result?.value ?? null };
  await writeFile(join(OUT, 'probe-report.json'), JSON.stringify(report, null, 2));
  console.log('--- probe log lines:', logs.length);
  for (const l of logs.slice(0, 40)) console.log(l.slice(0, 400));
  console.log('--- full state: recon/out/probe-report.json');
  tp.close();
  b.close();
} finally {
  chrome.kill();
  await writeFile(join(OUT, 'chrome.log'), chromeLog);
}
