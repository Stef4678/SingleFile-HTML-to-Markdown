# SingleFile HTML to Markdown

An [Eagle](https://eagle.cool/) 4.0+ plugin that converts selected
[SingleFile](https://github.com/gildas-lormeau/SingleFile) `.html` webpage
archives in your Eagle library into clean Markdown articles, using a local
Python helper powered by [Trafilatura](https://trafilatura.readthedocs.io/).

Select one or more SingleFile-saved pages in Eagle, run the plugin, and get
readable `.md` files — with the same filename as the input — that you can keep
on disk and optionally re-import back into Eagle.

![SingleFile HTML to Markdown plugin window](screenshots/screenshot1.png)

## Features

- **Batch conversion** — process all currently selected `.html`/`.htm` items
  in Eagle, sequentially, with a progress bar and per-item status.
- **Clean extraction** — Trafilatura strips navigation, ads, and boilerplate,
  keeping headings, links, tables, and formatting.
- **Three extraction modes**
  - *Balanced* (default) — Trafilatura defaults, with a recall fallback.
  - *Precision* — cleaner output, may drop some content (`favor_precision`).
  - *Recall* — keeps more content, may include boilerplate (`favor_recall`).
- **Metadata front matter** — every `.md` starts with YAML front matter
  (`title`, `date`, `author`, `source`, `site`) and an H1 title. Source URL
  and saved date are recovered from the SingleFile header comment when the
  page metadata is missing them.
- **Matching filenames** — the output file keeps the input item's name
  (sanitized for the filesystem), so an imported `.md` in Eagle does not get
  renamed after its first heading.
- **Optional re-import** — tick *"Also import the generated .md back into
  Eagle"* to add each Markdown file straight back to your library, tagged
  `article` and `markdown`, with the source URL attached.
- **Runs fully locally** — extraction happens on your machine via Python;
  nothing is uploaded anywhere.

## Requirements

- [Eagle 4.0+](https://eagle.cool/) (desktop)
- Python 3.8+ available on your `PATH` (or set a full path in the plugin)
- [Trafilatura](https://pypi.org/project/trafilatura/) for that Python:

```bash
pip install trafilatura
```

or, from this repo:

```bash
pip install -r requirements.txt
```

## Install in Eagle

1. In Eagle, open **Settings → Plugins** (or the plugin manager).
2. Choose **Install plugin from folder** / **Load unpacked plugin** and select
   this project's folder (the one containing `manifest.json`).
3. The plugin appears as **“SingleFile HTML to Markdown”**.
   If it doesn't show up, restart Eagle and check you picked the folder
   itself, not a parent folder.
4. Click **Check Python & Trafilatura** in the plugin window to verify your
   Python setup. If the check fails, install Trafilatura (see above) or set
   the full path to your `python.exe` / `python3` in the *Python executable*
   field.

No `npm install` is needed — the plugin UI runs inside Eagle's Electron
window and uses only Node built-ins (`fs`, `path`, `child_process`) exposed
by Eagle.

## Usage

1. In Eagle, select one or more SingleFile `.html` items.
2. Open the plugin and click **Refresh selection** — the selected items are
   listed with their file paths.
3. Click **Browse…** and choose an **output folder** for the generated `.md`
   files. (Any folder works — e.g. a `Markdown` folder next to your library,
   or your notes/Obsidian vault.)
4. Pick an extraction mode, optionally enable *re-import into Eagle*.
5. Click **Extract & Export Markdown**. Files are written with the same name
   as the input (`.md` extension); if a name already exists in the output
   folder, a ` (2)`, ` (3)` … suffix is added instead of overwriting.
6. **Cancel** stops the current extraction and the remaining queue.

Settings (Python path, output folder, mode, re-import toggle) are remembered
between runs via `localStorage`.

## How it works

```
Eagle selection ──► app.js ──► python extract.py <file.html> <mode>
                                   │
                                   └─► Trafilatura ──► JSON on stdout
                                        {title, date, author, sitename,
                                         source_url, tags, content}
app.js ◄── JSON ── builds Markdown (front matter + H1 + body),
                   writes <output folder>/<input name>.md,
                   optionally re-imports via eagle.item.addFromPath()
```

- [`manifest.json`](manifest.json) — Eagle plugin manifest (id `LOCALTRAFIMD1`).
- [`index.html`](index.html) / [`styles.css`](styles.css) — plugin window UI.
- [`app.js`](app.js) — Eagle API bridge: selection, settings, spawning Python,
  Markdown assembly, filename handling, optional re-import.
- [`extract.py`](extract.py) — standalone Trafilatura helper. Prints exactly
  one JSON object to stdout so the Node bridge can parse it reliably.
- [`requirements.txt`](requirements.txt) — Python dependency (`trafilatura>=1.6.0`).

### Using `extract.py` standalone

```bash
python extract.py path/to/page.html balanced
# {"status": "ok", "title": "...", "date": "2024-01-01", ..., "content": "..."}
```

Modes: `balanced`, `precision`, `recall`.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Plugin not visible in Eagle after adding | Make sure you selected the folder containing `manifest.json`, then restart Eagle. |
| “Trafilatura check failed” / “Python not found” | Run `pip install trafilatura` for the chosen interpreter, or set the full path to `python.exe` in the plugin settings. |
| “extract.py not found” | Keep `extract.py` next to `app.js` in the plugin folder. |
| Imported `.md` gets a different name in Eagle | Eagle names imports after the file by default only when no name is passed — this plugin passes the filename explicitly on re-import. If you import manually, rename the item after import. |
| Empty/garbled article | Try the *Recall* mode; some pages need permissive extraction. |

## License

[MIT](https://github.com/Stef4678/SingleFile-HTML-to-Markdown/blob/main/LICENSE) Copyright (c) 2026 Kerekes Stefan

## Third-party licenses

This plugin uses [Trafilatura](https://github.com/adbar/trafilatura) (Apache License 2.0), installed separately via pip — not bundled with this plugin.

Unofficial plugin. Not affiliated with Eagle, SingleFile, or Trafilatura. Names are used descriptively to indicate compatibility.
