# SAM Online TV for Windows

The same app as on the TV (DHAKA-FLIX and CircleFTP in one library), for Windows 10 / 11, 64-bit.

## Install
From [Releases](https://github.com/shaonirfan/sam-online-app-tv/releases), the newest **windows-v…**:

- `SAM-Online-TV-Windows-Setup-v….exe` installs it and can update itself (Settings → App update).
- `SAM-Online-TV-Windows-Portable-v….exe` runs without installing.

The files aren't signed, so Windows may show "Windows protected your PC": **More info → Run anyway**.

## Players
- **Built-in** (mpv): HEVC, AV1, AC3, DTS, TrueHD, styled and picture subtitles.
- **PotPlayer**, if it's installed: the *PotPlayer* button in the player, or always, with Settings → Video player. Your place is saved while PotPlayer plays.

## Mouse and keyboard
| | |
|---|---|
| Click / double-click the video | Pause / full screen |
| Wheel over the video | Volume |
| ← → | Back / forward 10 s, hold to go faster |
| Space, F or F11, M | Pause, full screen, mute |
| ↑ ↓ (buttons hidden) | Volume |
| C, A, N, P | Subtitles, audio, next, previous episode |
| Esc, Backspace, mouse back button | Back |
| Ctrl+F | Search |

## Build
`npm ci && npm run mpv && npm run dist` on Windows. The pages come from `../tizen` (shared with the Samsung app); `app/` replaces its player and platform parts, `main/` is the Electron side. `test/e2e.py` drives the finished app.

The bundled [mpv](https://mpv.io) 0.42.0 is GPL software and runs as a separate program; its licence is in `resources/mpv`, its source at https://github.com/mpv-player/mpv/tree/v0.42.0.
