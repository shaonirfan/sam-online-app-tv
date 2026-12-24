/** Blu-ray picture subtitles (PGS): turns one MKV block into pictures to paint over the video. */
function readRle(d, w, h) {
  const out = new Uint8Array(w * h);
  let i = 0, x = 0, y = 0;
  while (i < d.length && y < h) {
    let c = d[i++], n = 1;
    if (c === 0) {
      const f = d[i++];
      if (!f) { x = 0; y++; continue; } // end of line
      n = f & 0x3f;
      if (f & 0x40) n = (n << 8) | d[i++];
      c = f & 0x80 ? d[i++] : 0;
    }
    const at = y * w + x;
    if (c) out.fill(c, at, Math.min(at + n, (y + 1) * w));
    x += n;
  }
  return out;
}

/** {width, height, parts: [{x, y, w, h, rgba}]}; no parts = "clear the screen". */
export function decodePgs(b) {
  const colors = {}, objects = {};
  let screen = null, last = null;
  for (let p = 0; p + 3 <= b.length;) {
    const type = b[p], len = b[p + 1] * 256 + b[p + 2], a = p + 3, z = a + len, u16 = (i) => b[i] * 256 + b[i + 1];
    if (type === 0x16) {
      screen = { width: u16(a), height: u16(a + 2), palette: b[a + 9], parts: [] };
      for (let k = 0, q = a + 11; k < b[a + 10] && q + 8 <= z; k++) {
        screen.parts.push({ id: u16(q), x: u16(q + 4), y: u16(q + 6) });
        q += b[q + 3] & 0x80 ? 16 : 8;
      }
    } else if (type === 0x14) {
      const pal = (colors[b[a]] = colors[b[a]] || new Uint8Array(1024));
      for (let q = a + 2; q + 5 <= z; q += 5) {
        const Y = 1.164 * (b[q + 1] - 16), cr = b[q + 2] - 128, cb = b[q + 3] - 128, clip = (v) => Math.max(0, Math.min(255, Math.round(v)));
        pal.set([clip(Y + 1.793 * cr), clip(Y - 0.213 * cb - 0.533 * cr), clip(Y + 2.112 * cb), b[q + 4]], b[q] * 4);
      }
    } else if (type === 0x15) {
      const first = b[a + 3] & 0x80;
      if (first) last = objects[u16(a)] = { w: u16(a + 7), h: u16(a + 9), chunks: [b.subarray(a + 11, z)] };
      else if (last) last.chunks.push(b.subarray(a + 4, z)); // a big picture continues
    }
    p = z;
  }
  if (!screen) return null;
  const pal = colors[screen.palette] || colors[Object.keys(colors)[0]];
  screen.parts = screen.parts.map((s) => {
    const o = objects[s.id];
    if (!o || !pal || !o.w || !o.h || o.w * o.h > 1e7) return null;
    const all = new Uint8Array(o.chunks.reduce((n, c) => n + c.length, 0));
    o.chunks.reduce((n, c) => { all.set(c, n); return n + c.length; }, 0);
    const ix = readRle(all, o.w, o.h), rgba = new Uint8ClampedArray(o.w * o.h * 4);
    for (let i = 0; i < ix.length; i++) if (ix[i]) { const k = ix[i] * 4; rgba[i * 4] = pal[k]; rgba[i * 4 + 1] = pal[k + 1]; rgba[i * 4 + 2] = pal[k + 2]; rgba[i * 4 + 3] = pal[k + 3]; }
    return { x: s.x, y: s.y, w: o.w, h: o.h, rgba };
  }).filter(Boolean);
  return screen;
}

/** Number of pictures a block shows, without decoding them (0 = clears the screen). */
export function pgsCount(b) {
  for (let p = 0; p + 14 <= b.length; p += 3 + b[p + 1] * 256 + b[p + 2]) if (b[p] === 0x16) return b[p + 13];
  return 0;
}
