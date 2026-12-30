// No Ads for Twitch — detects ad breaks and plays the real live stream in a
// separate player on top of the Twitch player while the ad runs.
(() => {
  if (window.top !== window) return;

  const CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
  const PQ = 'ed230aa1e33e07eebb8928504583da78a5173989fadfb1ac94be06a04f3cdbe9';
  const PLAYER = '[data-a-target="video-player"][data-a-player-type="site"]';
  const CONTAINER = '.video-player__container';
  const AD = '[data-a-target="video-ad-countdown"],[data-a-target="video-ad-label"]';
  const POLL_MS = 700;
  const AD_END_HOLD_MS = 6000;
  const MIN_OVERLAY_MS = 3000;
  const MAX_OVERLAY_MS = 150000;
  const RESYNC_MIN_MS = 3000;

  /** @type {null | {root: HTMLElement, video: HTMLVideoElement, hls: any, host: HTMLElement, siteVideo: HTMLVideoElement, siteMuted: boolean, siteVolume: number, startedAt: number, height: number, resyncAt: number, dead: boolean}} */
  let live = null;
  // Clean session "parked" in advance: a session opened before the ad break
  // stays ad-free, unlike sessions created during the break.
  const park = { url: null, height: 0, at: 0, created: 0, busy: false, variants: [] };

  let adSeenAt = 0;
  let suppressUntil = 0;
  let path = location.pathname;
  let timer = 0;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const videoOf = (el) => el?.querySelector('video') ?? null;
  const channel = () => {
    const m = /^\/([A-Za-z0-9_]{2,25})\/?$/.exec(location.pathname);
    return m ? m[1].toLowerCase() : null;
  };

  async function accessToken(login) {
    const res = await fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      headers: { 'Client-ID': CLIENT_ID, 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({
        operationName: 'PlaybackAccessToken',
        variables: { isLive: true, login, isVod: false, vodID: '', playerType: 'embed', platform: 'web' },
        extensions: { persistedQuery: { version: 1, sha256Hash: PQ } },
      }),
    });
    const json = await res.json();
    const token = json?.data?.streamPlaybackAccessToken;
    if (!token) throw new Error('PlaybackAccessToken unavailable');
    return token;
  }

  // Master playlist + variants, then the media playlist for the wanted quality.
  // Returns a playlist without ad segments.
  async function cleanSource(login, wantedHeight) {
    let lastError = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const token = await accessToken(login);
        const url = new URL(`https://usher.ttvnw.net/api/v2/channel/hls/${login}.m3u8`);
        url.searchParams.set('sig', token.signature);
        url.searchParams.set('token', token.value);
        url.searchParams.set('allow_source', 'true');
        url.searchParams.set('allow_audio_only', 'true');

        const master = await (await fetch(url)).text();
        const lines = master.replaceAll('\r', '').split('\n');
        const variants = [];
        for (let i = 0; i < lines.length - 1; i++) {
          if (!lines[i].startsWith('#EXT-X-STREAM-INF') || !lines[i + 1].includes('.m3u8')) continue;
          variants.push({ height: Number(/RESOLUTION=\d+x(\d+)/.exec(lines[i])?.[1] ?? 0), url: lines[i + 1] });
        }
        if (!variants.length) throw new Error('no variant in manifest');

        variants.sort((a, b) => a.height - b.height);
        const pick =
          variants.find((v) => v.height >= wantedHeight) ?? variants[variants.length - 1];

        const media = await (await fetch(pick.url)).text();
        if (/stitched-ad/.test(media)) {
          lastError = new Error('stream still contains ads');
          await sleep(300);
          continue;
        }
        return { url: pick.url, variants, picked: pick.height };
      } catch (err) {
        lastError = err;
        await sleep(400);
      }
    }
    throw lastError ?? new Error('stream not found');
  }

  async function refreshPark(login, height) {
    if (park.busy) return;
    park.busy = true;
    try {
      const source = await cleanSource(login, height);
      console.debug('[noads] park created');
      park.url = source.url;
      park.variants = source.variants;
      park.height = height;
      park.at = Date.now();
      park.created = Date.now();
    } catch {
      park.url = null;
      park.at = Date.now();
      console.debug('[noads] park failed');
    } finally {
      park.busy = false;
    }
  }

  async function keepPark(login, height) {
    if (!park.url && Date.now() - park.at < 1500) return;
    const stale = !park.url || Date.now() - park.created > 600000 || Math.abs(park.height - height) > 180;
    if (stale) {
      await refreshPark(login, height);
      return;
    }
    if (Date.now() - park.at < 2500) return;
    try {
      const res = await fetch(park.url, { cache: 'no-store' });
      const text = await res.text();
      park.at = Date.now();
      if (!res.ok) {
        console.debug('[noads] park dead', res.status);
        park.url = null;
      } else if (/stitched-ad/.test(text)) {
        console.debug('[noads] park stitched');
        park.url = null;
      }
    } catch {
      park.url = null;
    }
  }

  async function takeSource(login, height) {
    if (park.url && Date.now() - park.at < 25000 && Math.abs(park.height - height) <= 180) {
      console.debug('[noads] source = park');

      return { url: park.url, variants: park.variants, picked: park.height };
    }
    console.debug('[noads] source = new token');
    return cleanSource(login, height);
  }

  function mount(site) {
    const host = site.querySelector(CONTAINER) ?? site;
    const siteVideo = videoOf(site);
    const root = document.createElement('div');
    root.id = 'ttv-noads';
    root.style.cssText =
      'position:absolute;inset:0;z-index:2147483000;background:#000;overflow:hidden';

    const shadow = root.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { display: block; }
        .wrap { position: absolute; inset: 0; display: flex; flex-direction: column; }
        video { flex: 1; width: 100%; min-height: 0; background: #000; object-fit: contain; }
        .bar { display: flex; align-items: center; gap: 10px; padding: 8px 12px; background: linear-gradient(transparent, rgba(0,0,0,.85)); color: #efeff1; font: 12px/1.2 Roobert, Inter, "Helvetica Neue", Helvetica, Arial, sans-serif; opacity: 0; transition: opacity .15s; }
        .wrap:hover .bar, .wrap.paused .bar { opacity: 1; }
        .bar button { background: none; border: 0; color: inherit; font-size: 16px; cursor: pointer; padding: 2px 4px; }
        .bar input[type=range] { width: 90px; accent-color: #9147ff; }
        .bar select { background: #18181b; color: inherit; border: 1px solid #3a3a3d; border-radius: 3px; padding: 2px; }
        .spacer { flex: 1; }
        .status { position: absolute; inset: 0; display: grid; place-items: center; color: #efeff1; font: 14px Roobert, Inter, Arial, sans-serif; pointer-events: none; }
        .status[hidden] { display: none; }
        .live { color: #eb0400; font-weight: 700; letter-spacing: .5px; }
      </style>
      <div class="wrap">
        <video playsinline autoplay></video>
        <div class="status"><span>Loading ad-free stream…</span></div>
        <div class="bar">
          <button data-act="play" title="Play / pause">⏸</button>
          <button data-act="mute" title="Mute / unmute">🔊</button>
          <input type="range" min="0" max="1" step="0.02" value="1" data-act="volume">
          <span class="live">AD-FREE</span>
          <span class="spacer"></span>
          <select data-act="quality" title="Quality"></select>
          <button data-act="fullscreen" title="Fullscreen">⛶</button>
        </div>
      </div>`;

    const video = shadow.querySelector('video');
    const bar = shadow.querySelector('.bar');
    const status = shadow.querySelector('.status');
    const quality = shadow.querySelector('[data-act=quality]');
    const playBtn = shadow.querySelector('[data-act=play]');
    const muteBtn = shadow.querySelector('[data-act=mute]');
    const volume = shadow.querySelector('[data-act=volume]');

    const siteMuted = siteVideo ? siteVideo.muted : true;
    const siteVolume = siteVideo ? siteVideo.volume : 1;
    if (siteVideo) {
      siteVideo.muted = true;
      siteVideo.play().catch(() => {});
    }
    video.muted = siteMuted;
    video.volume = siteVolume;
    volume.value = String(siteVolume);
    muteBtn.textContent = siteMuted ? '🔇' : '🔊';

    host.appendChild(root);

    console.debug('[noads] mount', location.pathname);
    const entry = { root, video, hls: null, host, siteVideo, siteMuted, siteVolume, startedAt: Date.now(), forced: 0, height: siteVideo?.videoHeight || 720, resyncAt: 0, dead: false };
    live = entry;

    const updateStatus = () => {
      status.hidden = video.readyState >= 2;
      bar.parentElement.classList.toggle('paused', video.paused);
      playBtn.textContent = video.paused ? '▶' : '⏸';
    };
    for (const ev of ['playing', 'pause', 'canplay', 'waiting']) video.addEventListener(ev, updateStatus);

    playBtn.onclick = () => (video.paused ? video.play() : video.pause());
    muteBtn.onclick = () => {
      video.muted = !video.muted;
      muteBtn.textContent = video.muted ? '🔇' : '🔊';
    };
    volume.oninput = () => {
      video.volume = Number(volume.value);
      video.muted = video.volume === 0;
      muteBtn.textContent = video.muted ? '🔇' : '🔊';
    };
    quality.onchange = () => {
      entry.height = Number(quality.value);
      void resync(entry, true);
    };
    shadow.querySelector('[data-act=fullscreen]').onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else root.requestFullscreen().catch(() => {});
    };

    void startStream(entry, shadow);
    return entry;
  }

  async function startStream(entry, shadow) {
    const login = channel();
    if (!login) return;
    let source = null;
    const deadline = Date.now() + 8000;
    for (let attempt = 0; !source && !entry.dead && Date.now() < deadline; attempt++) {
      if (attempt) await sleep(500);
      try {
        source = await takeSource(login, entry.height);
      } catch {}
    }
    if (entry.dead) return;
    if (!source) {
      console.debug('[noads] stream unavailable');
      teardown();
      suppressUntil = Date.now() + 20000;
      return;
    }

    const select = shadow.querySelector('[data-act=quality]');
    select.innerHTML = '';
    for (const v of [...(source.variants ?? [])].reverse()) {
      const opt = document.createElement('option');
      opt.value = String(v.height);
      opt.textContent = v.height ? `${v.height}p` : 'audio only';
      select.appendChild(opt);
    }
    if (source.picked) entry.height = source.picked;
    select.value = String(entry.height);

    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      liveSyncDurationCount: 3,
      backBufferLength: 60,
      manifestLoadingMaxRetry: 2,
      levelLoadingMaxRetry: 4,
      pLoader: GuardedLoader,
    });
    entry.hls = hls;
    hls.on(Hls.Events.ERROR, (_evt, data) => {
      if (!data.fatal) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
      else if (++entry.forced < 4) void resync(entry, true);
    });
    hls.attachMedia(entry.video);
    hls.on(Hls.Events.MEDIA_ATTACHED, () => hls.loadSource(source.url));
    entry.video.play().catch(() => {
      entry.video.muted = true;
      entry.video.play().catch(() => {});
    });
  }

  // Gets a new token and reloads the source at the live edge.
  async function resync(entry, force) {
    if (entry.dead || !entry.hls) return;
    const login = channel();
    if (!login) return;
    if (!force && Date.now() - entry.resyncAt < RESYNC_MIN_MS) return;
    entry.resyncAt = Date.now();
    for (let attempt = 0; attempt < 8 && !entry.dead; attempt++) {
      let source;
      try {
        source = await cleanSource(login, entry.height);
      } catch (err) {
        await sleep(500);
        continue;
      }
      if (entry.dead || !entry.hls) return;
      if (source.picked) entry.height = source.picked;
      park.url = source.url;
      park.variants = source.variants ?? park.variants;
      park.height = source.picked ?? entry.height;
      park.at = Date.now();
      park.created = Date.now();
      console.debug('[noads] resync requested', entry.height, 'picked', source.picked);
      entry.hls.loadSource(source.url);
      entry.video.play().catch(() => {});
      const select = entry.root.shadowRoot?.querySelector('[data-act=quality]');
      if (select) select.value = String(entry.height);
      return;
    }
  }

  // Loader that spots an ad playlist served during playback.
  class GuardedLoader extends Hls.DefaultConfig.loader {
    load(context, config, callbacks) {
      const done = callbacks.onSuccess;
      callbacks.onSuccess = (response, stats, ctx, network) => {
        const self = live;
        if (self && !self.dead && ctx.type === 'level' && typeof response?.data === 'string' && response.data.includes('stitched-ad')) {
          void resync(self, false);
        }
        done(response, stats, ctx, network);
      };
      super.load(context, config, callbacks);
    }
  }

  function teardown() {
    if (!live) return;
    console.debug('[noads] teardown');
    const entry = live;
    live = null;
    entry.dead = true;
    try {
      entry.hls?.destroy();
    } catch {}
    entry.root.remove();
    if (entry.siteVideo) {
      entry.siteVideo.muted = entry.siteMuted;
      entry.siteVideo.volume = entry.siteVolume;
      entry.siteVideo.play().catch(() => {});
    }
  }

  function tick() {
    if (location.pathname !== path) {
      path = location.pathname;
      adSeenAt = 0;
      park.url = null;
      park.at = 0;
      teardown();
    }

    const site = document.querySelector(PLAYER);
    const siteVideo = site ? videoOf(site) : null;
    const onAd = Boolean(site?.querySelector(AD));

    if (!live) {
      const login = channel();
      if (login && siteVideo && siteVideo.readyState > 1 && !siteVideo.paused) {
        void keepPark(login, siteVideo.videoHeight || 720);
      }
      if (!onAd) {
        adSeenAt = 0;
        return;
      }
      adSeenAt ||= Date.now();
      if (Date.now() < suppressUntil) return;
      if (!siteVideo || siteVideo.readyState < 1) return;
      if (siteVideo.videoWidth === 0) return;
      try {
        mount(site);
      } catch (err) {
        console.debug('[noads] mount failed', err.message);
        suppressUntil = Date.now() + 5000;
      }
      return;
    }

    const login = channel();
    if (login && siteVideo && !siteVideo.paused) void keepPark(login, siteVideo.videoHeight || live.height);

    if (live.siteVideo?.muted === false) live.siteVideo.muted = true;
    if (!document.contains(live.root)) {
      // React re-rendered the player: put our overlay back.
      console.debug('[noads] reinsert');
      const host = site?.querySelector(CONTAINER) ?? site;
      if (!host) return teardown();
      host.appendChild(live.root);
      live.host = host;
    }
    const age = Date.now() - live.startedAt;
    if (age > MAX_OVERLAY_MS) return teardown();
    if (!onAd && age > MIN_OVERLAY_MS) {
      adSeenAt ||= Date.now();
      if (Date.now() - adSeenAt > AD_END_HOLD_MS) teardown();
    } else {
      adSeenAt = 0;
    }
  }

  console.debug('[noads] ready', location.pathname);

  function boot() {
    clearInterval(timer);
    timer = setInterval(tick, POLL_MS);
    tick();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
