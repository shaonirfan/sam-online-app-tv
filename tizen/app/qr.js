import qrcode from 'qrcode-generator';

/** White square of [size] px with the QR code of [text]. */
export function qrCanvas(text, size, level) {
  const q = qrcode(0, level || 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount(), k = Math.floor(size / (n + 8)), c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = c.height = k * (n + 8); // four light modules all round, as readers expect
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect((x + 4) * k, (y + 4) * k, k, k);
  return c;
}
