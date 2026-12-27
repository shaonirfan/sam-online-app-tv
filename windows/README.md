# SAM Online TV for Windows

DHAKA-FLIX and CircleFTP in one library, as a desktop program for Windows 10 / 11 (64-bit), with its own interface and player.

## Install
From [Releases](https://github.com/shaonirfan/sam-online-app-tv/releases), the newest **windows-v…**:

- `SAM-Online-TV-Windows-Setup-v….exe` installs it and can update itself (Settings → App update).
- `SAM-Online-TV-Windows-Portable-v….exe` runs without installing.

The files aren't signed, so Windows may show "Windows protected your PC": **More info → Run anyway**.

## Players
- **Built-in** (mpv): HEVC, AV1, AC3, DTS, TrueHD, styled and picture subtitles; speed, picture and sound settings, playlist, frame pictures, playback information.
- **Explain with Gemini** (Subtitles panel): what difficult English lines mean, in Bangla or English, as a second subtitle; saved as `Downloads\SAM Online TV\<video>_explained.bn.srt`. Uses your own key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey), kept on the computer. In the built-in player only.
- **PotPlayer**, if it's installed: *Open in PotPlayer* on any title, or always, with Settings → Video player. Episodes go in as a playlist, and your place is saved while PotPlayer plays.

## Bars
In full screen the picture stays clear: pausing and jumping only show a line of text. The title bar comes when the pointer is at the top edge, the controls when it is at the bottom edge. In a window both come with any movement of the pointer and leave when it rests.

## Keyboard
F1 lists every shortcut. The main ones: Space, ← → (jump), ↑ ↓ (volume), Enter or F (full screen), C / A (subtitles, audio), N / P (episodes), [ ] (speed), Ctrl+F (search), Alt+← (back). Right-click anything for more.

## Build
`npm ci && npm run mpv && npm run dist` on Windows. `app/` is the interface, `main/` the Electron side; reading the servers, search and subtitles come from `../tizen/src`, shared with the Samsung app. `test/e2e.py` drives the finished app, including a real PotPlayer and a real update.

The bundled [mpv](https://mpv.io) 0.42.0 is GPL software and runs as a separate program; its licence is in `resources/mpv`, its source at https://github.com/mpv-player/mpv/tree/v0.42.0.
