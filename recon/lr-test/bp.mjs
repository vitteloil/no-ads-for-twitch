const url = process.argv[2];
const page = (await (await fetch('http://127.0.0.1:9333/json/list')).json()).find(t => t.url.startsWith(url))
  || await (await fetch('http://127.0.0.1:9333/json/new?' + encodeURIComponent(url), {method:'PUT'})).json();
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id=0; const p=new Map(); const events=[];
ws.addEventListener('message', e => { const m = JSON.parse(e.data);
  if (m.id && p.has(m.id)) p.get(m.id)(m); else if (m.method) events.push(m.method + (m.method==='Debugger.paused' ? ':'+JSON.stringify(m.params.callFrames?.map(f=>({u:f.url,l:f.location.lineNumber}))) : ''));
});
await new Promise(r=>ws.addEventListener('open',r,{once:true}));
const send=(method,params={})=>new Promise(res=>{const i=++id;p.set(i,res);ws.send(JSON.stringify({id:i,method,params}));});
await send('Debugger.enable'); await send('Page.enable');
const bp = await send('Debugger.setBreakpointByUrl', { lineNumber: 0, urlRegex: 'chrome-extension://.*/us\\.js' });
console.log('bp', JSON.stringify(bp.result?.locations ?? bp));
await send('Page.reload', {ignoreCache:true});
await new Promise(r=>setTimeout(r,2500));
console.log('events', events.slice(0,12));
process.exit(0);
