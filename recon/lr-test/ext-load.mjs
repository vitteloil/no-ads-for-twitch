const port = process.argv[2], path = process.argv[3];
const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const ws = new WebSocket(v.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (pending.has(m.id)) pending.get(m.id)(m); });
await new Promise(r => ws.addEventListener('open', r, {once:true}));
const send = (method, params={}) => new Promise(res => { const i=++id; pending.set(i,res); ws.send(JSON.stringify({id:i,method,params})); });
console.log(JSON.stringify(await send('Extensions.loadUnpacked', { path }), null, 1));
process.exit(0);
