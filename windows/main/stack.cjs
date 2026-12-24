/**
 * Windows only: Chromium keeps a window of its own ("Intermediate D3D Window") inside ours, and mpv's lands
 * underneath it, invisible. This puts mpv's on top of that one.
 */
let raise = () => {};
if (process.platform === 'win32') {
  const user32 = require('koffi').load('user32.dll');
  const FindWindowEx = user32.func('intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, str16 cls, str16 title)');
  const SetWindowPos = user32.func('bool __stdcall SetWindowPos(intptr_t h, intptr_t after, int x, int y, int w, int h2, uint32_t flags)');
  raise = (parent) => {
    const m = FindWindowEx(parent, 0, 'mpv', null);
    if (m) SetWindowPos(m, 0, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010 | 0x4000); // no size, no move, no activation, don't wait
    return !!m;
  };
}
module.exports = { raise };
