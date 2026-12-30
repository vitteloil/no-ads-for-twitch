// Minimal CDP helper for recon against the debugging Chrome (port 9222).
// Commands:
//   eval <js>          evaluate in the twitch page
//   net <secs>         log network (page + workers), console, exceptions
//   frames             print frame + target tree
const PORT = 9222;

export async function targets() {
  const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return r.json();
}

export async function attach(match = 'twitch.tv') {
  const list = await targets();
  const t = list.find((x) => x.type === 'page' && x.url.includes(match));
  if (!t) throw new Error(`no page target matching ${match}`);
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)));
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method) for (const l of listeners) l(msg);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify(sessionId ? { id: n, method, params, sessionId } : { id: n, method, params }));
    });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  return { ws, send, on: (fn) => listeners.push(fn), close: () => ws.close(), info: t };
}

export async function evaluate(js) {
  const c = await attach();
  const r = await c.send('Runtime.evaluate', {
    expression: js,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  });
  c.close();
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

const cmd = process.argv[2];
if (cmd === 'eval') {
  const out = await evaluate(process.argv[3]);
  console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 1));
} else if (cmd === 'frames') {
  const c = await attach();
  await c.send('Page.enable');
  const roots = await c.send('Page.getFrameTree');
  const walk = (n, d = 0) => {
    console.log('  '.repeat(d) + n.frame.id + ' ' + n.frame.url);
    for (const ch of n.childFrames ?? []) walk(ch, d + 1);
  };
  walk(roots.frameTree);
  const all = await c.send('Target.getTargets');
  console.log('--- targets');
  for (const t of all.targetInfos) console.log(t.type, t.targetId, t.url);
  c.close();
} else if (cmd === 'net') {
  const secs = Number(process.argv[3] ?? 10);
  const c = await attach();
  const watch = async (sessionId) => {
    for (const m of ['Network.enable', 'Runtime.enable', 'Log.enable']) await c.send(m, {}, sessionId).catch(() => {});
  };
  c.on((m) => {
    const s = m.sessionId;
    const pre = s ? `[${s.slice(0, 6)}] ` : '';
    if (m.method === 'Network.responseReceived') {
      const u = m.params.response.url;
      if (/m3u8|usher|hls\.ttvnw/.test(u)) console.log(pre + 'RESP', m.params.response.status, u.slice(0, 240));
    }
    if (m.method === 'Network.loadingFailed') console.log(pre + 'FAIL', m.params.errorText, m.params.requestId);
    if (m.method === 'Runtime.consoleAPICalled')
      console.log(pre + 'CONS', m.params.type, m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300));
    if (m.method === 'Runtime.exceptionThrown')
      console.log(pre + 'EXC', (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 400));
  });
  await watch();
  await c.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  const { targetInfos } = await c.send('Target.getTargets');
  for (const t of targetInfos.filter((t) => t.type === 'worker' || t.type === 'service_worker')) {
    const { sessionId } = await c.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
    await watch(sessionId);
  }
  await new Promise((r) => setTimeout(r, secs * 1000));
  c.close();
} else {
  console.log('usage: cdp.mjs eval <js> | net <secs> | frames');
}
