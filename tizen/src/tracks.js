/** Readable audio / subtitle track names (port of TrackLabels.kt), from AVPlay's track info. */
const SPAM = /(https?:\/\/|www\.|t\.me\/|telegram|@[a-z0-9_]{3,}|\b[a-z0-9-]{2,}\.(org|com|net|in|me|xyz|io|cc|to|tv|link|site|online|pro|club|top|lol|vip|bd|co|info|biz|mx|ws|fun|lat|live|cam|world)\b)/i;
const NAMES = {
  en: 'English', eng: 'English', enm: 'Middle English', ja: 'Japanese', jpn: 'Japanese', ko: 'Korean', kor: 'Korean',
  hi: 'Hindi', hin: 'Hindi', bn: 'Bangla', ben: 'Bangla', ar: 'Arabic', ara: 'Arabic', es: 'Spanish', spa: 'Spanish',
  fr: 'French', fre: 'French', fra: 'French', de: 'German', ger: 'German', deu: 'German', zh: 'Chinese', chi: 'Chinese', zho: 'Chinese',
  pt: 'Portuguese', por: 'Portuguese', it: 'Italian', ita: 'Italian', ru: 'Russian', rus: 'Russian', th: 'Thai', tha: 'Thai',
  id: 'Indonesian', ind: 'Indonesian', ms: 'Malay', may: 'Malay', msa: 'Malay', tr: 'Turkish', tur: 'Turkish', vi: 'Vietnamese', vie: 'Vietnamese',
  ur: 'Urdu', urd: 'Urdu', ta: 'Tamil', tam: 'Tamil', te: 'Telugu', tel: 'Telugu', ml: 'Malayalam', mal: 'Malayalam', kn: 'Kannada', kan: 'Kannada',
  mr: 'Marathi', mar: 'Marathi', pl: 'Polish', pol: 'Polish', nl: 'Dutch', dut: 'Dutch', nld: 'Dutch', sv: 'Swedish', swe: 'Swedish',
  no: 'Norwegian', nor: 'Norwegian', nob: 'Norwegian', da: 'Danish', dan: 'Danish', fi: 'Finnish', fin: 'Finnish', el: 'Greek', gre: 'Greek', ell: 'Greek',
  he: 'Hebrew', heb: 'Hebrew', fa: 'Persian', per: 'Persian', fas: 'Persian', uk: 'Ukrainian', ukr: 'Ukrainian', cs: 'Czech', cze: 'Czech', ces: 'Czech',
  hu: 'Hungarian', hun: 'Hungarian', ro: 'Romanian', rum: 'Romanian', ron: 'Romanian', fil: 'Filipino', tl: 'Filipino', tgl: 'Tagalog',
};
export const isSpamName = (n) => SPAM.test(n) || /^\W*[\w-]+\.[a-z]{2,7}\W*$/i.test(n); // also any lone "HDHub4u.Ag"

export function language(code) {
  const c = (code || '').trim().toLowerCase();
  if (!c || /^(und|zxx|mul|notset|unknown|none|null)$/.test(c)) return null;
  return NAMES[c] || NAMES[c.split(/[-_]/)[0]] || c;
}

const CODECS = [[/^(mp4a|aac)/i, 'AAC'], [/^(e-?ac-?3|ec-?3)/i, 'Dolby Digital+'], [/^(a[c_]?-?3|ac-?3|dolby)/i, 'Dolby Digital'], [/^(true|mlp)/i, 'TrueHD'], [/^dts/i, 'DTS'], [/^opus/i, 'Opus'], [/^(vorb)/i, 'Vorbis'], [/^fl?ac/i, 'FLAC'], [/^(mp3|mpga|\.mp3)/i, 'MP3']];
const TEXTS = [[/(ass|ssa)/i, 'ASS'], [/vtt/i, 'VTT'], [/(srt|subrip|utf-?8|tx3g|text)/i, 'SRT'], [/(pgs|hdmv)/i, 'PGS'], [/(vob|dvd)/i, 'VobSub']];
const pick = (table, v) => { const r = table.filter((p) => p[0].test(v || ''))[0]; return r ? r[1] : null; };

export function trackLabel(t) {
  const lang = language(t.lang), parts = [];
  if (lang) parts.push(lang);
  const name = (t.name || '').trim();
  if (name && !isSpamName(name) && name !== lang) parts.push(name);
  if (t.type === 'AUDIO') {
    const ch = { 1: 'Mono', 2: 'Stereo', 6: '5.1', 8: '7.1' }[t.channels] || (t.channels ? t.channels + ' ch' : null);
    if (ch) parts.push(ch);
  }
  if (t.forced && !/forced/i.test(name)) parts.push('Forced');
  const c = pick(t.type === 'AUDIO' ? CODECS : TEXTS, t.codec);
  if (c) parts.push(c);
  return parts.join(' · ') || (t.type === 'AUDIO' ? 'Audio' : 'Subtitle');
}

/** Numbers repeated labels: "English · ASS", "English · ASS (2)". */
export function disambiguate(labels) {
  const n = {};
  return labels.map((l) => { n[l] = (n[l] || 0) + 1; return n[l] > 1 ? l + ' (' + n[l] + ')' : l; });
}
