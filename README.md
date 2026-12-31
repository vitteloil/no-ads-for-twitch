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

**Recommended:** install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/mlibnhldhmjggoingimbmkbciejhiplk). Chrome then keeps it up to date automatically.

### Manual installation

1. Download `no-ads-for-twitch-1.0.1.zip` from the [latest release](https://github.com/vitteloil/no-ads-for-twitch/releases/latest) and extract it to a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the extracted folder (or `extension/` if you cloned this repository).

Extensions installed this way do not update automatically. Do not keep both versions enabled at the same time.

## Privacy

No analytics, and nothing is sent to the developer. The extension only runs on `www.twitch.tv` and only contacts Twitch's servers. See the [privacy policy](store/privacy-policy.md).

## Known limits

- Channel pages only (`www.twitch.tv/<channel>`), not embeds or the pop-out player.
- During an ad, Twitch's controls are hidden; the replacement player has its own (play, sound, quality, fullscreen).
- During an ad, two streams are downloaded (the muted Twitch one and the clean one).
- Outside ads, a background session is kept alive: about 5 KB/s of playlists.
- Relies on undocumented Twitch markers (`data-a-target`, `data-a-player-type`, `stitched-ad`). If Twitch changes them, detection breaks.
- The token is anonymous: no login needed, and no Twitch account is used.

## Files

- `extension/`: the extension itself (`manifest.json`, `content.js`, icons, and hls.js 1.6.13).
- `store/`: Chrome Web Store texts and screenshot.
- `tools/`, `recon/`: development scripts used to study the Twitch player.

## Third-party code

`extension/hls.min.js` is [hls.js](https://github.com/video-dev/hls.js), under the Apache License 2.0. See `extension/hls.LICENSE.txt`.

## License

The project's own code is under the [MIT License](LICENSE). Third-party code keeps its own license (see above).
