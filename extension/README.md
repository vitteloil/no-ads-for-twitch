# No Ads for Twitch

Chrome extension (MV3) that detects Twitch ad breaks and plays the real live stream instead of the ad. Not affiliated with Twitch.

## Why it works

Twitch only injects an ad break into playback sessions **created during the ad window**: a session opened before the break keeps receiving the live stream. The extension keeps a clean session ready in advance and swaps to it as soon as an ad starts.

## How it works

1. A content script runs on `www.twitch.tv` and watches the player.
2. When an ad marker appears (`video-ad-countdown` / `video-ad-label`), it places a replacement player over the Twitch player.
3. It plays the clean session. If none is ready, it requests a `PlaybackAccessToken` (public web client, `playerType=embed`) and fetches the HLS manifest.
4. If the playlist still contains ad segments (`stitched-ad`), it retries with a new token. The hls.js loader checks every playlist and resyncs to the live edge if an ad comes back.
5. The clean session is polled continuously and renewed every 10 minutes.
6. The Twitch player keeps running **muted** underneath. After the break, the replacement player is removed and Twitch gets its sound and controls back.

## Installation

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension/` folder.

## Known limits

- Channel pages only (`www.twitch.tv/<channel>`), not embeds or the pop-out player.
- During an ad, Twitch's controls are hidden; the replacement player has its own (play, sound, quality, fullscreen).
- During an ad, two streams are downloaded (the muted Twitch one and the clean one).
- Outside ads, a background session is kept alive: about 5 KB/s of playlists.
- Relies on undocumented Twitch markers (`data-a-target`, `data-a-player-type`, `stitched-ad`). If Twitch changes them, detection breaks.
- The token is anonymous: no login needed, and no Twitch account is used.

## Files

- `manifest.json` — permissions and injection.
- `content.js` — detection, replacement player, resync.
- `hls.min.js` — hls.js 1.6.13 (HLS playback through MSE).
- `icons/` — icons.
