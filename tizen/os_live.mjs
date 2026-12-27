import * as os from './src/opensubtitles.js';
os.configure({ key: process.env.OS_KEY.trim() });
const u = (n) => 'http://127.0.0.1:9/' + encodeURIComponent(n);
for (const [n, s, t] of [['Hail Mary (2026) 1080p WEB-DL [Dual Audio] [Hindi+Malayalam] x264.mkv', 'Hail Mary (2026)'], ['WALL-E (2008) 1080p.mkv', ''], ['Breaking.Bad.S01E05.720p.mkv', 'Breaking Bad'], ['Oppenheimer.2023.1080p.mkv', ''], ['Money.Heist.S01E01.1080p.mkv', 'Money Heist'], ['The.Office.S02E03.mkv', 'The Office (US)'], ['Spider-Man No Way Home (2021) 1080p.mkv', ''], ['x.mkv', '', 'hail mary 2026']]) {
  try { const l = await os.searchOnline(u(n), s, t); console.log('LIVE', n, '->', l.length, l.slice(0, 3).map((x) => [x.release, x.downloads, x.other || 'ok'].join(' | '))); } catch (e) { console.log('LIVE', n, 'ERR', e.message); }
  await new Promise((r) => setTimeout(r, 1500));
}
