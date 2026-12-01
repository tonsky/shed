# Shed

Small web tools at https://shed.tonsky.me. Plain static files, no build step.

- [Decomposer](https://shed.tonsky.me/decomposer): break text into Unicode code points, grouped by grapheme.

## Layout

```
index.html              tool list
shared/shed.css         fonts, colors, page frame, header
shared/shed.js          tool registry + header with tool switcher
shared/fonts/           Inter, JetBrains Mono (SIL OFL)
<tool>/index.html       one directory per tool, served at /<tool>
```

Adding a tool: create `<tool>/index.html` with `<header class="crumbs" data-tool="<tool>">`, include `/shared/shed.css` and `/shared/shed.js`, and add the tool to `tools` in `shared/shed.js`. Use absolute paths (`/shared/…`): pages are served without a trailing slash.

## Unicode data

`decomposer/ucd.txt` (names, general categories, scripts) is generated from the Unicode Character Database:

```
python3 scripts/gen_ucd.py
```

## Fonts

The handwriting in the Decomposer text field (Shantell Sans, falling back to Playpen Sans and its Arabic, Hebrew, Devanagari and Thai families) is self-hosted from Google Fonts. `decomposer/fonts/` and `decomposer/fonts.css` are generated:

```
python3 scripts/fetch_fonts.py
```

## Running locally

```
python3 -m http.server
```

then open http://localhost:8000/decomposer/ (the server in production also answers `/decomposer`).

## Deploy

Hosted by Houston on Sofia as service `shed`; every push to `main` deploys.
