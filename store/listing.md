# Chrome Web Store: text to paste

## Store listing: description

No Ads for Twitch keeps the live stream on screen during Twitch ad breaks.

When an ad break starts on a channel page, the extension places a simple player over the Twitch player and shows the live stream. When the break ends, it steps aside and gives you back the normal Twitch player.

FEATURES
• Detects ad breaks automatically, with nothing to configure
• Play, volume, quality and fullscreen controls during the break
• Returns to the normal Twitch player afterwards
• No analytics, and no data sent to the developer

GOOD TO KNOW
• Works on live channel pages at www.twitch.tv, not on embedded or pop-out players
• Uses extra bandwidth during a break, because two streams load at once
• May stop working if Twitch changes its site

No Ads for Twitch is an independent project. It is not affiliated with, endorsed by or sponsored by Twitch Interactive, Inc. Twitch is a trademark of its owner.

## Privacy: single purpose

Replaces ad breaks on Twitch live channel pages with the channel's live stream.

## Privacy: host permission justification

The extension requests no API permissions and no host_permissions. Its only site access is the content script on https://www.twitch.tv/*. This is needed to detect an ad break in the Twitch video player and show a replacement player with the channel's live stream. The script requests the stream from Twitch's own servers. It does not run on any other site, and no data is sent to the developer.

## Privacy: remote code

No, I am not using remote code. (hls.js 1.6.13 is bundled in the package as hls.min.js.)

## Test instructions

No account or login needed.
1. Open https://www.twitch.tv and choose a live channel with many viewers.
2. Leave it playing until an ad break starts. Reloading the page often triggers one.
3. A replacement player appears over the Twitch player and shows the live stream. Hover over it to see its controls and the "AD-FREE" label.
4. When the break ends, it is removed and the Twitch player returns.
