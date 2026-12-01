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

// Script values that aren't a real script, so they're left out
const NO_SCRIPT = new Set(['Common', 'Inherited', 'Unknown']);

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

const field = document.querySelector('.field');
const input = document.querySelector('.input');
const mirror = document.querySelector('.mirror');
const list = document.querySelector('.code-points');
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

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

function row(cp) {
  const code = `<a class="code" href="https://unicodeplus.com/U+${hex(cp)}" target="_blank" rel="noopener">U+${hex(cp)}</a>`;
  if (!ucd) {
    return `<div class="row">${glyph(cp, 'Lo')}${code}</div>`;
  }
  const gc = lookupRange(ucd.gc, cp);
  const script = lookupRange(ucd.sc, cp);
  const category = CATEGORIES[gc] ?? gc;
  // Common (shared: digits, punctuation, emoji), Inherited (takes the script of its base:
  // combining marks, ZWJ, variation selectors) and Unknown (unassigned) say nothing useful
  const meta = NO_SCRIPT.has(script) ? category : `${category}, ${script}`;
  const { name, label, abbr } = describe(cp, gc);
  return `<div class="row">
    ${glyph(cp, gc, abbr)}
    ${code}
    <span class="info">
      <span class="name${label ? ' label' : ''}" title="${escape(name)}">${escape(name)}</span>
      <span class="meta" title="${escape(meta)}">${escape(meta)}</span>
    </span>
  </div>`;
}

function render() {
  const text = input.value;
  let codePoints = 0;
  const html = [];
  // index: UTF-16 offset of the grapheme in the text, for highlighting it in the notepad
  for (const { segment, index } of segmenter.segment(text)) {
    const rows = [];
    for (const ch of segment) {
      codePoints++;
      if (codePoints <= MAX_ROWS) rows.push(row(ch.codePointAt(0)));
    }
    if (rows.length) {
      html.push(`<div class="grapheme" data-start="${index}" data-end="${index + segment.length}">${rows.join('')}</div>`);
    }
  }
  if (codePoints > MAX_ROWS) {
    html.push(`<div class="more">${plural(codePoints - MAX_ROWS, 'more code point', 'more code points')} not shown</div>`);
  }
  list.innerHTML = html.join('');
}

// ---- Notepad: text drawn by .mirror over the textarea, with the hovered grapheme, ----
// ---- the selection and the caret                                                   ----
// The mirror is a single text node: splitting it into elements would break shaping across the
// split (contextual alternates in handwriting fonts, joining), so the highlight uses the CSS
// Custom Highlight API, and the selection and the caret are positioned by measuring Ranges.
// Both span exactly one line box: with caps two dot steps tall and the baseline on a dot,
// that's half a dot step above the caps and half below the baseline, so lines don't overlap

const selectionEl = document.createElement('div');
selectionEl.className = 'selection';
const markEl = document.createElement('div');
markEl.className = 'selection mark';
mirror.before(selectionEl, markEl);
const caretEl = document.createElement('div');
caretEl.className = 'caret';
caretEl.hidden = true;
field.append(caretEl);

let highlight = null; // [start, end) of the hovered grapheme, in the list or in the notepad

// Client rect of a caret position in the mirror's text node
function caretRect(node, offset) {
  const range = new Range();
  range.setStart(node, offset);
  const rects = range.getClientRects();
  return rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
}

// Notepad geometry: lines are line boxes, lineOf(rect) is the index of the line a rect is on
// (rects of fallback fonts and emoji differ in height, their middles don't)
function metrics() {
  const box = field.getBoundingClientRect();
  const style = getComputedStyle(mirror);
  const lineHeight = parseFloat(style.lineHeight);
  const padTop = parseFloat(style.paddingTop);
  return {
    box, lineHeight,
    lineOf: r => Math.floor((r.top + r.height / 2 - box.top - padTop) / lineHeight),
    lineTop: i => padTop + i * lineHeight,
  };
}

function paint() {
  const text = input.value;
  // Zero-width space keeps a trailing empty line (after a final newline) from collapsing
  if (mirror.textContent !== text + '\u200B') mirror.textContent = text + '\u200B';
  const node = mirror.firstChild;

  if (globalThis.CSS?.highlights) {
    if (highlight) {
      const range = new Range();
      range.setStart(node, highlight[0]);
      range.setEnd(node, highlight[1]);
      CSS.highlights.set('grapheme', new Highlight(range));
    } else {
      CSS.highlights.delete('grapheme');
    }
  }

  const { box, lineHeight, lineOf, lineTop } = metrics();
  const stubWidth = lineHeight / 6;
  const focused = document.activeElement === input;
  const start = Math.min(input.selectionStart, text.length);
  const end = Math.min(input.selectionEnd, text.length);

  // One rectangle per line, from the leftmost to the rightmost glyph of [from, to). A line
  // break in the range adds a stub after the end of its line (so selecting a newline shows,
  // also together with text); a range of only zero-width characters gets a stub too
  function lineRects(from, to) {
    const lines = new Map();
    const add = (i, l, r) => {
      const cur = lines.get(i);
      lines.set(i, cur ? [Math.min(cur[0], l), Math.max(cur[1], r)] : [l, r]);
    };
    const range = new Range();
    range.setStart(node, from);
    range.setEnd(node, to);
    for (const r of range.getClientRects()) {
      if (r.width) add(lineOf(r), r.left, r.right);
    }
    for (let p = text.indexOf('\n', from); p !== -1 && p < to; p = text.indexOf('\n', p + 1)) {
      const r = caretRect(node, p);
      add(lineOf(r), r.left, r.left + stubWidth);
    }
    if (!lines.size) {
      const r = caretRect(node, from);
      add(lineOf(r), r.left, r.left + stubWidth);
    }
    return [...lines].map(([i, [l, r]]) =>
      `<div style="left:${l - box.left}px;top:${lineTop(i)}px;width:${r - l}px;height:${lineHeight}px"></div>`
    ).join('');
  }

  // Hovered grapheme: red ink (above) plus a red box, so emoji and spaces show it too
  markEl.innerHTML = highlight ? lineRects(highlight[0], highlight[1]) : '';

  selectionEl.classList.toggle('inactive', !focused);
  selectionEl.innerHTML = start !== end ? lineRects(start, end) : '';

  // The same in the list: selected graphemes blue, the hovered one red
  list.classList.toggle('inactive', !focused);
  for (const g of list.querySelectorAll('.grapheme')) {
    const gs = +g.dataset.start, ge = +g.dataset.end;
    g.classList.toggle('selected', gs < end && ge > start);
    g.classList.toggle('hovered', highlight !== null && gs === highlight[0]);
  }

  // Caret: the same height as the selection, so a selection grows out of it
  if (!focused || start !== end) {
    caretEl.hidden = true;
    return;
  }
  const rect = caretRect(node, start);
  caretEl.style.left = rect.left - box.left + 'px';
  caretEl.style.top = lineTop(lineOf(rect)) + 'px';
  caretEl.style.height = lineHeight + 'px';
  caretEl.hidden = false;
  // Restart blinking, so the caret is solid right after it moves
  caretEl.style.animation = 'none';
  caretEl.offsetWidth;
  caretEl.style.animation = '';
}

// Where each grapheme is drawn, for hit testing the pointer in the notepad. Cached until the
// text or the layout changes
let hitTargets = null;
function graphemeAt(x, y) {
  const { box, lineHeight, lineOf, lineTop } = metrics();
  if (!hitTargets) {
    hitTargets = [];
    const node = mirror.firstChild, range = new Range();
    for (const { segment, index } of segmenter.segment(input.value)) {
      range.setStart(node, index);
      range.setEnd(node, index + segment.length);
      for (const r of range.getClientRects()) {
        if (r.width) hitTargets.push({ start: index, end: index + segment.length, line: lineOf(r), left: r.left - box.left, right: r.right - box.left });
      }
    }
  }
  const line = Math.floor((y - box.top - lineTop(0)) / lineHeight);
  const t = hitTargets.find(t => t.line === line && x - box.left >= t.left && x - box.left < t.right);
  return t ? [t.start, t.end] : null;
}

// Hover works both ways: a grapheme in the list lights up in the notepad, and a grapheme under
// the pointer in the notepad lights up in the list (scrolled into view)
function onPointer(e) {
  let next = null, inNotepad = false;
  if (e.target === input) {
    inNotepad = true;
    // Not while selecting with the mouse
    if (!e.buttons) next = graphemeAt(e.clientX, e.clientY);
  } else {
    const g = e.target.closest?.('.grapheme');
    if (g) next = [+g.dataset.start, +g.dataset.end];
  }
  if (String(next) === String(highlight)) return;
  highlight = next;
  paint();
  if (inNotepad && next) list.querySelector(`.grapheme[data-start="${next[0]}"]`)?.scrollIntoView({ block: 'nearest' });
}
document.addEventListener('pointerover', onPointer);
document.addEventListener('pointermove', onPointer);
document.addEventListener('pointerout', e => {
  if (!e.relatedTarget && highlight) { highlight = null; paint(); }
});
// Chrome and Safari report textarea selection changes on document, Firefox on the textarea
document.addEventListener('selectionchange', paint);
input.addEventListener('selectionchange', paint);
input.addEventListener('focus', paint);
input.addEventListener('blur', paint);
// Layout changes move everything: web fonts arriving, the window resizing
function relayout() { hitTargets = null; paint(); }
document.fonts.addEventListener('loadingdone', relayout);
new ResizeObserver(relayout).observe(field);

// ---- Input, URL ----

function resize() {
  if (CSS.supports('field-sizing', 'content')) return;
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 'px';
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
  highlight = null;
  render();
  relayout();
  clearTimeout(hashTimer);
  hashTimer = setTimeout(writeHash, 300);
});
window.addEventListener('hashchange', () => { readHash(); resize(); highlight = null; render(); relayout(); });

readHash();
resize();
input.setSelectionRange(input.value.length, input.value.length);
render();
paint();

fetch('/decomposer/ucd.txt')
  .then(r => { if (!r.ok) throw new Error(r.status); return r.text(); })
  .then(text => { ucd = parseUcd(text); render(); paint(); })
  .catch(e => console.error('Failed to load Unicode data', e));
