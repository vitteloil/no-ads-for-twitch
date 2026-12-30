#!/usr/bin/env node
// Twitch anti-ad recon probe.
// Usage: node tools/probe.mjs [channel] [seconds] [outDir]
//
// Pulls PlaybackAccessToken via the public web client id, resolves the HLS
// playlist for each playerType, and logs ad-marker transitions. Writes raw
// playlists (ad + clean) into outDir for offline parser work.
//
// No auth: anonymous tokens are enough to observe the same manifests the
// player sees. If Twitch ever requires Client-Integrity, reuse headers from a
// live tab instead (see docs/FINDINGS.md, "Open questions").

import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const CHANNEL = process.argv[2] ?? 'lirik';
const SECONDS = Number(process.argv[3] ?? 60);
const OUT = process.argv[4] ?? './samples';

const CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
const PQ_HASH = 'ed230aa1e33e07eebb8928504583da78a5173989fadfb1ac94be06a04f3cdbe9';
const PLAYER_TYPES = ['site', 'popout', 'embed', 'autoplay'];

async function token(playerType) {
  const res = await fetch('https://gql.twitch.tv/gql', {
    method: 'POST',
    headers: { 'Client-ID': CLIENT_ID, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      operationName: 'PlaybackAccessToken',
      variables: { isLive: true, login: CHANNEL, isVod: false, vodID: '', playerType, platform: playerType === 'autoplay' ? 'android' : 'web' },
      extensions: { persistedQuery: { version: 1, sha256Hash: PQ_HASH } },
    }),
  });
  const json = await res.json();
  const t = json?.data?.streamPlaybackAccessToken;
  if (!t) throw new Error(`no token for ${playerType}: ${JSON.stringify(json).slice(0, 300)}`);
  return t;
}

// api/v2 is what the web player uses today; api/ (v1) still answers and carries
// X-TV-TWITCH-INFO instead of EXT-X-SESSION-DATA.
async function manifest(playerType, api = 'v2') {
  const t = await token(playerType);
  const url = new URL(`https://usher.ttvnw.net/api/${api === 'v2' ? 'v2/' : ''}channel/hls/${CHANNEL}.m3u8`);
  url.searchParams.set('sig', t.signature);
  url.searchParams.set('token', t.value);
  url.searchParams.set('allow_source', 'true');
  url.searchParams.set('allow_audio_only', 'true');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`usher ${res.status} (${playerType}/${api})`);
  const text = await res.text();
  const variants = [];
  const lines = text.replaceAll('\r', '').split('\n');
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].startsWith('#EXT-X-STREAM-INF') && lines[i + 1].includes('.m3u8')) {
      const res480 = /RESOLUTION=(\d+x\d+)/.exec(lines[i])?.[1] ?? '?';
      variants.push({ inf: lines[i], url: lines[i + 1], resolution: res480 });
    }
  }
  return { text, variants };
}

function analyse(playlist) {
  const lines = playlist.replaceAll('\r', '').split('\n');
  const adSegments = [];
  let curDur = null;
  let adRanges = 0;
  let liveSegments = 0;
  let adTaggedSegments = 0;
  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) {
      curDur = Number.parseFloat(line.slice(8).split(',')[0]);
      if (line.includes(',live')) liveSegments++;
    } else if (/CLASS="twitch-stitched-ad"/.test(line)) {
      adRanges++;
    } else if (line.startsWith('#') || line === '') {
      continue;
    } else if (curDur !== null) {
      adSegments.push(curDur); // URL line; ad iff the preceding EXTINF lacked ",live"
      curDur = null;
      adTaggedSegments++;
    }
  }
  return {
    ad: /stitched/i.test(playlist),
    adRanges,
    midroll: /"midroll"|"MIDROLL"/i.test(playlist),
    liveSegments,
    segments: adTaggedSegments,
    adSeconds: adSegments.reduce((a, b) => a + b, 0),
    bytes: playlist.length,
  };
}

async function sampleTag(playerType) {
  const enc = await manifest(playerType);
  const pick = enc.variants.find((v) => v.resolution === '1280x720') ?? enc.variants[0];
  const media = await (await fetch(pick.url)).text();
  return { enc, pick, media, stats: analyse(media) };
}

await mkdir(OUT, { recursive: true });
const log = [];
let last = null;
let savedAd = false;
let savedClean = false;
const started = Date.now();

while (Date.now() - started < SECONDS * 1000) {
  const ts = new Date().toISOString();
  try {
    const s = await sampleTag('site');
    const key = s.stats.ad ? 'AD' : 'clean';
    if (key !== last) {
      const row = { ts, state: key, ...s.stats, resolution: s.pick.resolution };
      if (key === 'AD') {
        const others = {};
        for (const pt of PLAYER_TYPES) {
          try {
            const o = await sampleTag(pt);
            others[pt] = { ad: o.stats.ad, segments: o.stats.segments, bytes: o.stats.bytes };
          } catch (err) {
            others[pt] = { error: err.message };
          }
        }
        row.others = others;
        if (!savedAd) {
          await writeFile(join(OUT, 'adtag-encodings.m3u8'), s.enc.text);
          await writeFile(join(OUT, 'adtag-media.m3u8'), s.media);
          savedAd = true;
        }
      } else if (!savedClean) {
        await writeFile(join(OUT, 'clean-encodings.m3u8'), s.enc.text);
        await writeFile(join(OUT, 'clean-media.m3u8'), s.media);
        savedClean = true;
      }
      console.log(JSON.stringify(row));
      log.push(row);
      last = key;
    }
  } catch (err) {
    console.log(JSON.stringify({ ts, error: err.message }));
  }
  await new Promise((r) => setTimeout(r, 3000));
}
await writeFile(join(OUT, 'transitions.json'), JSON.stringify(log, null, 2));
console.log(`done: ${log.length} transitions, savedAd=${savedAd} savedClean=${savedClean}`);
