// Injected at document_start into the Twitch page (main world) by the recon harness.
(() => {
  if (window.__probeInstalled) return;
  window.__probeInstalled = true;
  const R = window.__probeState = { fetches: [], xhrs: [], workers: [], blobs: [], decoders: [], workerMsgs: [] };
  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : input?.url;
      if (url && /m3u8|playlist|usher|\/channel\/hls\/|gql/i.test(url)) R.fetches.push({ t: Date.now(), url: String(url).slice(0, 160), via: 'window.fetch' });
    } catch {}
    return origFetch.apply(this, arguments);
  };
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      if (/m3u8|playlist|usher|\/channel\/hls\/|gql/i.test(String(url))) R.xhrs.push({ t: Date.now(), url: String(url).slice(0, 160), via: 'xhr' });
    } catch {}
    return origOpen.apply(this, arguments);
  };
  const OrigBlob = window.Blob;
  window.Blob = class Blob extends OrigBlob {
    constructor(parts, opts) {
      super(parts, opts);
      try {
        const text = (parts || []).map((p) => (typeof p === 'string' ? p : '<buffer>')).join('');
        R.blobs.push({ t: Date.now(), type: opts?.type ?? '', len: text.length, text: text.slice(0, 200000) });
      } catch {}
    }
  };
  const OrigWorker = window.Worker;
  window.Worker = class Worker extends OrigWorker {
    constructor(url, opts) {
      super(url, opts);
      try { R.workers.push({ t: Date.now(), url: String(url).slice(0, 120) }); } catch {}
      // Peek at what the worker posts back (messages crossing the boundary).
      this.addEventListener('message', (e) => {
        try {
          const d = e.data;
          const keys = d && typeof d === 'object' ? Object.keys(d).slice(0, 8) : typeof d;
          if (R.workerMsgs.length < 40) R.workerMsgs.push({ t: Date.now(), keys });
        } catch {}
      });
    }
  };
  const OrigTD = window.TextDecoder;
  window.TextDecoder = class TextDecoder extends OrigTD {
    decode(input, opts) {
      const out = super.decode(input, opts);
      try {
        if (typeof out === 'string' && out.includes('#EXTM3U' && 'EXTM3U') && R.decoders.length < 20)
          R.decoders.push({ t: Date.now(), len: out.length, via: 'main-thread TextDecoder', head: out.slice(0, 80) });
      } catch {}
      return out;
    }
  };
  window.__probeReport = () => ({
    fetches: R.fetches.slice(-25), xhrs: R.xhrs.slice(-10), workers: R.workers,
    workerMsgs: R.workerMsgs, decoders: R.decoders,
    blobs: R.blobs.map((b) => ({ len: b.len, type: b.type, head: b.text.slice(0, 120), hasM3U8: b.text.includes('#EXTM3U'), hasFetch: /\bfetch\s*\(/.test(b.text) })),
  });
})();
