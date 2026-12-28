# SAM Online TV for Samsung

The Android TV app rebuilt for Samsung Smart TVs, **2018 models and newer (Tizen 4+)**. The TV must be on a SAM Online / BDIX connection.

## Install

Samsung only accepts apps signed for your own TV, so [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung) (free, open source; Windows, macOS, Linux, Raspberry Pi 64-bit, Android, iPhone) signs and installs the file. The first install asks for a Samsung account sign-in.

1. **On the TV:** open **Apps**, press `1 2 3 4 5` on the remote (or the on-screen number pad), turn **Developer mode** on, and enter the IP address of the computer or phone you install from. Then hold the power button until the TV restarts.
2. Download `SAM-Online-TV-Samsung.wgt` from the newest release whose tag starts with `tizen-v`: <https://github.com/shaonirfan/sam-online-app-tv/releases>
3. In Apps2Samsung, choose your TV, pick the downloaded file and press **Install**.

From a terminal (for example a Raspberry Pi on the same network):

```sh
apps2samsung-cli scan
apps2samsung-cli install SAM-Online-TV-Samsung.wgt --tv <TV IP> --no-browser --launch
```

Install a newer version the same way; My List and progress stay as long as the old copy isn't removed first.

## Different from the Android app

- No downloads: Samsung gives web apps too little storage for films.
- Subtitles inside MKV files are read by the app itself: SRT, ASS, WebVTT and Blu-ray picture subtitles (PGS). VobSub (DVD pictures) isn't supported.
- MKV files without an index can't be fast-forwarded by Samsung's player. For those the app reads the file itself (H.264 / HEVC with AAC, AC3 or E-AC3 sound) from the first jump on.
- No playback-speed menu: Samsung's player has no 0.5x-2x speeds.
- Formats depend on the TV. Many models from 2018 on have no DTS sound.
- Settings shows when a new version exists, but it has to be installed as above.
- The keyboard key on the search screen opens Samsung's own keyboard instead of voice search.

Text size of subtitles and explanations: **Subtitles → Text size**.

## Difficult lines explained (Gemini)
While a video plays: **Subtitles → Explain in Bangla** or **English**. The English subtitle (on screen, from the folder, inside the MKV, or found on OpenSubtitles) is explained 15 lines at a time from the scene on screen on, and shown at the top as a second subtitle. Everything done is kept on the TV. It needs your own key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey): scan the code on the TV and paste the key on the phone. The key passes through ntfy.sh encrypted with a one-time pad that only the QR code holds, and stays on the TV.

## Your own subtitles, from a phone
While a video plays: **Subtitles → From phone…**, scan the code, choose an `.srt`, `.vtt`, `.ass` or a `.zip` with them, send. Bookmark the page: later files need no scanning and replace the one on screen. The last file is kept for that video.

The phone's page is [`docs/index.html`](../docs/index.html) (GitHub Pages: Settings → Pages → Deploy from a branch → `main`, `/docs`). Files travel through [ntfy.sh](https://ntfy.sh) on a channel named by the TV's random code; anyone who knows the code can send to that TV, and *New code* replaces it. The TV connects there only after the code was shown once.

## Natural BD and live TV
Its movies and series are under **Natural BD** in the menu, on the first page, in the search, and among the copies of titles the other servers have too. The site opens only on its partner internet lines, and gives videos only to people with an account: the TV shows a code to scan, you sign in and confirm it on your phone. No password comes to the TV. Sign out under Settings.

While watching a channel:

| Key | |
|---|---|
| ▲ ▼ or CH | next / previous channel; press quickly to run through the names |
| OK or ◀ | list of channels over the picture, ◀ ▶ there changes the group |
| 0-9 | the channel's number |
| ▶ | pause, add to *My channels*, sound, back to the last channel |
| Back | closes what is open, then the channel |

A Samsung web app can't send cookies to another site, so a small helper ([`service/`](service)) runs beside the app and talks to Natural BD. It answers only to this app on this TV. This uses the site's own web API: a change there can break it.

## Remote

OK play/pause · ◀ ▶ seek 10 s (hold for faster) · ▲ ▼ controls · Back closes · ▶ on a poster plays it at once.

## Development

```sh
npm ci
npm test                                  # logic, scraper, subtitles, the helper, strict AVPlay mock
npm run build                             # dist/*.wgt (unsigned)
python3 tools/preview.py /tmp/shots       # drives the app in Chrome with remote keys, saves screenshots
```

`src/` is logic without UI, `app/` is the TV interface. The OpenSubtitles key comes from the `OPENSUBTITLES_API_KEY` environment variable at build time.
