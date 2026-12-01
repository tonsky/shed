#!/usr/bin/env python3
"""
Builds decomposer/ucd.txt from the Unicode Character Database.

    python3 scripts/gen_ucd.py            # downloads UCD/latest from unicode.org
    python3 scripts/gen_ucd.py <ucd-dir>  # uses local UnicodeData.txt, Scripts.txt, NameAliases.txt

Output format (one text file, served compressed):

    18.0.0                        Unicode version
    @gc                           general category ranges: "<hex start> <gc>", each up to the next start
    @sc                           script ranges, same shape, long script names ("Common")
    @ranges                       algorithmic names: "<hex first> <hex last> <prefix>", name = prefix + hex
    @words                        dictionary for @names, one word per line, most frequent first
    @names                        "<hex delta from previous cp> <word indices in base 36, '.'-joined>"
                                  with an optional "|<ABBR>" suffix (alias abbreviation, e.g. ZWJ)
"""
import collections, os, re, sys, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'decomposer', 'ucd.txt')
URL = 'https://www.unicode.org/Public/UCD/latest/ucd/'

def read(src, name):
    if src:
        with open(os.path.join(src, name), encoding='utf-8') as f:
            return f.read()
    with urllib.request.urlopen(URL + name) as r:
        return r.read().decode('utf-8')

def lines(text):
    for line in text.split('\n'):
        line = line.split('#', 1)[0].strip()
        if line:
            yield [f.strip() for f in line.split(';')]

def b36(n):
    s = ''
    while True:
        n, r = divmod(n, 36)
        s = '0123456789abcdefghijklmnopqrstuvwxyz'[r] + s
        if n == 0:
            return s

def main():
    src = sys.argv[1] if len(sys.argv) > 1 else None

    version = re.search(r'Scripts-(\d+\.\d+\.\d+)\.txt', read(src, 'Scripts.txt')).group(1)

    # NameAliases: control/figment names for <control> code points, abbreviations for badges
    aliases = collections.defaultdict(dict)
    for cp, alias, kind in lines(read(src, 'NameAliases.txt')):
        aliases[int(cp, 16)].setdefault(kind, alias)

    # UnicodeData
    gc = {}            # cp -> gc, only explicitly listed cps; ranges filled below
    names = {}         # cp -> name
    ranges = []        # (first, last, prefix)
    gc_ranges = []     # (first, last, gc) for First/Last pairs
    first = None
    for f in lines(read(src, 'UnicodeData.txt')):
        cp, name, cat = int(f[0], 16), f[1], f[2]
        if name.endswith(', First>'):
            first = cp
            continue
        if name.endswith(', Last>'):
            gc_ranges.append((first, cp, cat))
            label = name[1:-len(', Last>')]
            if label.startswith('CJK Ideograph'):
                ranges.append((first, cp, 'CJK UNIFIED IDEOGRAPH-'))
            elif label.endswith('Ideograph') or label.endswith('Ideograph Supplement'):
                # Tangut Ideograph, Tangut Ideograph Supplement
                ranges.append((first, cp, label.split()[0].upper() + ' IDEOGRAPH-'))
            # Hangul Syllable is algorithmic (computed in JS), others (surrogates, private use) have no name
            continue
        gc[cp] = cat
        if name.startswith('<'):
            a = aliases.get(cp, {})
            name = a.get('control') or a.get('figment') or f[10] or ''
        if name:
            names[cp] = name

    # Some named ideographs are listed one per line with names like "CJK COMPATIBILITY IDEOGRAPH-F900",
    # "KHITAN SMALL SCRIPT CHARACTER-18B00", "NUSHU CHARACTER-1B170": fold runs of them into ranges
    algo = re.compile(r'^(.*-)([0-9A-F]{4,6})$')
    run = None
    def flush():
        if run and run[1] - run[0] >= 16:
            ranges.append(run)
            for cp in range(run[0], run[1] + 1):
                del names[cp]
    for cp in sorted(names):
        m = algo.match(names[cp])
        if m and int(m.group(2), 16) == cp:
            if run and run[2] == m.group(1) and run[1] == cp - 1:
                run = (run[0], cp, run[2])
                continue
            flush()
            run = (cp, cp, m.group(1))
        else:
            flush()
            run = None
    flush()
    ranges.sort()

    # gc ranges over the whole code space; unlisted code points are Cn
    cats = ['Cn'] * 0x110000
    for cp, c in gc.items():
        cats[cp] = c
    for a, b, c in gc_ranges:
        cats[a:b + 1] = [c] * (b - a + 1)

    scripts = ['Unknown'] * 0x110000
    for f in lines(read(src, 'Scripts.txt')):
        a, _, b = f[0].partition('..')
        a = int(a, 16)
        b = int(b, 16) if b else a
        scripts[a:b + 1] = [f[1].replace('_', ' ')] * (b - a + 1)

    def runs(values):
        out, prev = [], None
        for cp, v in enumerate(values):
            if v != prev:
                out.append(f'{cp:x} {v}')
                prev = v
        return out

    # Word dictionary for names. Words split on spaces, hyphens kept attached ("TYPE-4", "HYPHEN-MINUS")
    freq = collections.Counter(w for n in names.values() for w in n.split(' '))
    words = [w for w, _ in freq.most_common()]
    index = {w: i for i, w in enumerate(words)}

    out = [version, '@gc', *runs(cats), '@sc', *runs(scripts), '@ranges']
    out += [f'{a:x} {b:x} {p}' for a, b, p in ranges]
    out += ['@words', *words, '@names']
    prev = 0
    for cp in sorted(set(names) | {cp for cp, a in aliases.items() if 'abbreviation' in a}):
        line = f'{cp - prev:x} ' + '.'.join(b36(index[w]) for w in names.get(cp, '').split(' ') if w)
        abbr = aliases.get(cp, {}).get('abbreviation')
        if abbr:
            line += '|' + abbr
        out.append(line)
        prev = cp

    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('\n'.join(out) + '\n')
    print(f'Unicode {version}: {len(names)} names, {len(ranges)} ranges, {len(words)} words -> {os.path.relpath(OUT, ROOT)}')

main()
