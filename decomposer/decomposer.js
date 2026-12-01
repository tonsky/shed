import { escape } from '/shared/shed.js';

const MAX_ROWS = 1000;      // code points rendered; the rest are counted
const MAX_HASH = 1000;      // longer text isn't mirrored into the URL

const CATEGORIES = {
  Lu: 'Uppercase letter', Ll: 'Lowercase letter', Lt: 'Titlecase letter', Lm: 'Modifier letter', Lo: 'Other letter',
  Mn: 'Nonspacing mark', Mc: 'Spacing mark', Me: 'Enclosing mark',
  Nd: 'Decimal number', Nl: 'Letter number', No: 'Other number',
  Pc: 'Connector punctuation', Pd: 'Dash punctuation', Ps: 'Open punctuation', Pe: 'Close punctuation',
  Pi: 'Initial punctuation', Pf: 'Final punctuation', Po: 'Other punctuation',
  Sm: 'Math symbol', Sc: 'Currency symbol', Sk: 'Modifier symbol', So: 'Other symbol',
  Zs: 'Space separator', Zl: 'Line separator', Zp: 'Paragraph separator',
  Cc: 'Control', Cf: 'Format', Cs: 'Surrogate', Co: 'Private use', Cn: 'Unassigned',
};

// Categories drawn as an empty outlined box instead of a glyph
const BLANK = new Set(['Zs', 'Zl', 'Zp', 'Cc', 'Cf', 'Cs', 'Cn']);

// Words kept upper-case when title-casing names
const ACRONYMS = new Set(['CJK', 'APL', 'IPA', 'OK', 'SOS', 'NG', 'VS', 'CL', 'ID', 'ATM', 'WC', 'DVD', 'CD', 'TV', 'PC', 'SMS']);

// ---- Unicode data (decomposer/ucd.txt, built by scripts/gen_ucd.py) ----

let ucd = null;

function parseUcd(text) {
  const data = {
    version: '',
    gc: { starts: [], values: [] },
    sc: { starts: [], values: [] },
    ranges: [],
    words: [],
    names: new Map(),
  };
  const lines = text.split('\n');
  data.version = lines[0];
  let section = null, cp = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    if (line[0] === '@') { section = line.slice(1); continue; }
    const sp = line.indexOf(' ');
    switch (section) {
      case 'gc':
      case 'sc':
        data[section].starts.push(parseInt(line.slice(0, sp), 16));
        data[section].values.push(line.slice(sp + 1));
        break;
      case 'ranges': {
        const [a, b, ...prefix] = line.split(' ');
        data.ranges.push([parseInt(a, 16), parseInt(b, 16), prefix.join(' ')]);
        break;
      }
      case 'words':
        data.words.push(line);
        break;
      case 'names':
        cp += parseInt(line.slice(0, sp), 16);
        data.names.set(cp, line.slice(sp + 1));
        break;
    }
  }
  return data;
}

function lookupRange(table, cp) {
  let lo = 0, hi = table.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (table.starts[mid] <= cp) lo = mid; else hi = mid - 1;
  }
  return table.values[lo];
}

const hex = cp => cp.toString(16).toUpperCase().padStart(4, '0');

const HANGUL_L = 'G GG N D DD R M B BB S SS  J JJ C K T P H'.split(' ');
const HANGUL_V = 'A AE YA YAE EO E YEO YE O WA WAE OE YO U WEO WE WI YU EU YI I'.split(' ');
const HANGUL_T = ' G GG GS N NJ NH D L LG LM LB LS LT LP LH M B BS S SS NG J C K T P H'.split(' ');

function hangulName(cp) {
  const s = cp - 0xAC00;
  const l = Math.floor(s / 588), v = Math.floor((s % 588) / 28), t = s % 28;
  return 'HANGUL SYLLABLE ' + HANGUL_L[l] + HANGUL_V[v] + HANGUL_T[t];
}

function titleCase(name) {
  return name.split(' ').map(word =>
    word.split('-').map(part =>
      part.length <= 1 || /\d/.test(part) || ACRONYMS.has(part)
        ? part
        : part[0] + part.slice(1).toLowerCase()
    ).join('-')
  ).join(' ');
}

// { name, label, abbr }: label = true when there's no real name, only a description
function describe(cp, gc) {
  const raw = ucd.names.get(cp);
  if (raw !== undefined) {
    const [indices, abbr] = raw.split('|');
    const name = indices ? indices.split('.').map(i => ucd.words[parseInt(i, 36)]).join(' ') : '';
    return { name: titleCase(name), abbr };
  }
  for (const [a, b, prefix] of ucd.ranges) {
    if (a <= cp && cp <= b) return { name: titleCase(prefix) + hex(cp) };
  }
  if (cp >= 0xAC00 && cp <= 0xD7A3) return { name: titleCase(hangulName(cp)) };
  switch (gc) {
    case 'Cs': return { name: (cp < 0xDC00 ? 'High' : 'Low') + ' surrogate (unpaired)', label: true };
    case 'Co': return { name: 'Private use', label: true };
    case 'Cn': return {
      name: (cp & 0xFFFE) === 0xFFFE || (cp >= 0xFDD0 && cp <= 0xFDEF) ? 'Noncharacter' : 'Unassigned',
      label: true,
    };
  }
  return { name: '', label: true };
}

// ---- Rendering ----

const input = document.querySelector('.input');
const bytesLine = document.querySelector('.bytes');
const list = document.querySelector('.code-points');
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const encoder = new TextEncoder();

const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

// Unpaired surrogates encode as EF BF BD (U+FFFD), same as TextEncoder does for the whole string
function utf8Bytes(ch) {
  return [...encoder.encode(ch)].map(b => b.toString(16).toUpperCase().padStart(2, '0'));
}

function glyph(cp, gc, abbr) {
  const isMark = gc === 'Mn' || gc === 'Mc' || gc === 'Me';
  if (BLANK.has(gc) || (isMark && abbr)) {
    // Spaces stay empty; controls, format characters and variation selectors show their abbreviation
    const text = abbr && gc[0] !== 'Z' ? `<span class="glyph-abbr">${escape(abbr)}</span>` : '';
    return `<span class="glyph blank" aria-hidden="true">${text}</span>`;
  }
  const ch = String.fromCodePoint(cp);
  return `<span class="glyph" aria-hidden="true">${escape(isMark ? '\u25CC' + ch : ch)}</span>`;
}

function row(cp, i) {
  const code = `<span class="code"><span class="code-text">U+${hex(cp)}</span></span>`;
  if (!ucd) {
    return `<div class="row" data-i="${i}">${glyph(cp, 'Lo')}${code}</div>`;
  }
  const gc = lookupRange(ucd.gc, cp);
  const script = lookupRange(ucd.sc, cp);
  const category = CATEGORIES[gc] ?? gc;
  const { name, label, abbr } = describe(cp, gc);
  return `<div class="row" data-i="${i}">
    ${glyph(cp, gc, abbr)}
    ${code}
    <span class="info">
      <span class="name${label ? ' label' : ''}" title="${escape(name)}">${escape(name)}</span>
      <span class="meta">
        <span class="script" title="${escape(script)}">${escape(script)}</span>
        <span class="category" title="${escape(category)}">${escape(category)}</span>
      </span>
    </span>
  </div>`;
}

function render() {
  const text = input.value;
  let codePoints = 0, utf8 = 0;
  const rowsHtml = [], bytesHtml = [];

  for (const { segment } of segmenter.segment(text)) {
    const rows = [], chips = [];
    for (const ch of segment) {
      const cp = ch.codePointAt(0);
      const bytes = utf8Bytes(ch);
      codePoints++;
      utf8 += bytes.length;
      if (codePoints > MAX_ROWS) continue;
      rows.push(row(cp, codePoints - 1));
      chips.push(`<span class="chip" data-i="${codePoints - 1}" title="U+${hex(cp)}">${bytes.join(' ')}</span>`);
    }
    if (rows.length) {
      rowsHtml.push(`<div class="grapheme">${rows.join('')}</div>`);
      bytesHtml.push(`<span class="bytes-grapheme">${chips.join('')}</span>`);
    }
  }
  if (codePoints > MAX_ROWS) {
    rowsHtml.push(`<div class="more">${plural(codePoints - MAX_ROWS, 'more code point', 'more code points')} not shown</div>`);
    bytesHtml.push(`<span class="bytes-more">…</span>`);
  }

  bytesLine.innerHTML = bytesHtml.join('');
  bytesLine.setAttribute('aria-label', `UTF-8, ${plural(utf8, 'byte', 'bytes')}`);
  list.innerHTML = rowsHtml.join('');
}

// Hovering a byte chip highlights its row and vice versa
let highlighted = null;
function highlight(i) {
  if (i === highlighted) return;
  document.querySelectorAll('.hl').forEach(el => el.classList.remove('hl'));
  highlighted = i;
  if (i !== null) document.querySelectorAll(`[data-i="${i}"]`).forEach(el => el.classList.add('hl'));
}
document.addEventListener('pointerover', e => {
  const el = e.target.closest?.('.chip, .row');
  highlight(el ? el.dataset.i : null);
});

// ---- Input, URL ----

function resize() {
  if (CSS.supports('field-sizing', 'content')) return;
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 2 + 'px';
}

function readHash() {
  if (!location.hash) return;
  try {
    input.value = decodeURIComponent(location.hash.slice(1));
  } catch {
    input.value = location.hash.slice(1);
  }
}

function writeHash() {
  const text = input.value;
  let url = location.pathname + location.search;
  // isWellFormed: encodeURIComponent throws on unpaired surrogates
  if (text && text.length <= MAX_HASH && text.isWellFormed()) url += '#' + encodeURIComponent(text);
  history.replaceState(null, '', url);
}

let hashTimer;
input.addEventListener('input', () => {
  resize();
  highlighted = null;
  render();
  clearTimeout(hashTimer);
  hashTimer = setTimeout(writeHash, 300);
});
window.addEventListener('hashchange', () => { readHash(); resize(); render(); });

readHash();
resize();
input.setSelectionRange(input.value.length, input.value.length);
render();

fetch('/decomposer/ucd.txt')
  .then(r => { if (!r.ok) throw new Error(r.status); return r.text(); })
  .then(text => { ucd = parseUcd(text); render(); })
  .catch(e => console.error('Failed to load Unicode data', e));
