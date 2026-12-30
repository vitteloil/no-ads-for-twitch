#!/usr/bin/env node
// Minimal CDP driver: node cdp.mjs <port> <url-or-"list"> [expr]
// Prints JSON of evaluated expression in the target's main world.
const [port, targetUrl, expr] = process.argv.slice(2);
const base = `http://127.0.0.1:${port}`;

if (targetUrl === 'list') {
  const list = await (await fetch(`${base}/json/list`)).json();
  for (const t of list) console.log(`${t.type}\t${t.url}`);
  process.exit(0);
}

let page = (await (await fetch(`${base}/json/list`)).json()).find((t) => t.url.startsWith(targetUrl));
if (!page) {
  page = await (await fetch(`${base}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' })).json();
  await new Promise((r) => setTimeout(r, 800));
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg);
});
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
await send('Runtime.enable');
const res = await send('Runtime.evaluate', { expression: expr ?? '1', awaitPromise: true, returnByValue: true });
console.log(JSON.stringify(res.result?.result?.value ?? res.result, null, 1));
ws.close();
