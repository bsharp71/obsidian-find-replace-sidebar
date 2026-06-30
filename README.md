# Find & Replace

An Obsidian plugin that brings basic, expected find-and-replace functionality
to Obsidian — match case, whole word, regex, and preserve case — in a sidecar panel.

## Why this exists

Obsidian's built-in find-and-replace (`Ctrl/Cmd+H`) covers match case and
regex, but has no preserve-case option: replacing `dallas` → `frisco` won't
turn `Dallas` into `Frisco` or `DALLAS` into `FRISCO` automatically. This is a
basic feature in editors like VS Code, and as of this writing there's no
Obsidian core support or community plugin that fills the gap.

This plugin adds that missing piece, along with a few other things you'd
expect from a real find/replace tool: a persistent results panel (not a
modal that blocks the document while you're trying to read it), live
highlighting in the editor, and the ability to step through and verify
matches before committing to a replacement.

## Features

- **Match case** — restrict matches to the exact casing typed in Find
- **Whole word** — don't match inside other words (`cat` won't hit `concatenate`)
- **Regex** — Find is interpreted as a regular expression; supports capture
  groups (`$1`, `$2`, ...) in Replace
- **Preserve case** — re-cases the replacement to match the casing of each
  matched instance:
  - `dallas` → `frisco`
  - `Dallas` → `Frisco`
  - `DALLAS` → `FRISCO`

  Mixed casing that doesn't fit a clean lower/Title/UPPER pattern (e.g.
  `iPhone`) is left as your literal replacement text rather than guessed at.
- **Right-sidebar panel** — stays open alongside your document instead of
  blocking it. Switch notes, scroll, edit — the panel keeps working.
- **Live highlighting** — matches light up in the editor as you type. Toggle
  **Show all matches** to highlight every match at once, or leave it off to
  highlight only the currently selected match.
- **Match list with context** — every match is listed with ~30 characters of
  surrounding text so you can verify what you're about to change before
  committing. Click any item to jump straight to it.
- **Step through matches** — Prev/Next buttons move the active selection one
  match at a time.
- **Replace one or all** — Replace acts on just the currently selected
  match; Replace All processes the whole note in one pass.

## What it doesn't do

- **Single note only.** This operates on whichever note is open in the main
  editor area, not vault-wide. There's no bulk find/replace across multiple
  files.
- **No find-in-selection.** It searches the whole document, not just a
  highlighted block of text.

If you need vault-wide replace, look at the **Global Search and Replace**
or **Regex Find/Replace** community plugins — this one is intentionally
scoped to "fix the gap in per-note find/replace," not vault-wide refactoring.

## Installation

### From a release

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest
   release.
2. Create a folder named `obsidian-find-replace-sidebar` inside your vault's
   `.obsidian/plugins/` directory.
3. Copy the three files into that folder.
4. In Obsidian, go to **Settings → Community plugins**, make sure
   **Restricted mode** is off, and enable **Find & Replace Sidebar**.

### From source

```bash
git clone https://github.com/bsharp71/obsidian-find-replace-sidebar.git
cd obsidian-find-replace-sidebar
npm install
npm run build
```

This produces `main.js` at the project root. Copy it, along with
`manifest.json` and `styles.css`, into
`YourVault/.obsidian/plugins/obsidian-find-replace-sidebar/` as above.

For active development, use `npm run dev` instead of `npm run build` — it
watches for changes and rebuilds automatically. Symlinking this project
folder directly into `.obsidian/plugins/` is the usual workflow so you don't
have to copy files after every change.

## Usage

1. Open the panel via the **search icon in the left ribbon**, or run
   **"Open find and replace panel"** from the command palette
   (`Ctrl/Cmd+P`).
2. Type your search term in **Find**. Matches highlight live in the editor
   and populate the results list below.
3. Type your replacement in **Replace**.
4. Toggle whichever options you need — **Match case**, **Whole word**,
   **Regex**, **Preserve case**, **Show all matches**.
5. Use **↑ Prev** / **↓ Next** to step through matches, or click an entry in
   the results list to jump to it directly.
6. Click **Replace** to replace just the currently selected match, or
   **Replace all** to replace every match in the note at once.

The panel remembers your last search term, replacement, and toggle states
between sessions.

### Regex capture groups

With **Regex** enabled, you can reference captured groups in the Replace
field using standard `$1`, `$2`, ... syntax:

- Find: `foo(\d+)bar`
- Replace: `num=$1`
- `foo123bar` → `num=123`

**Preserve case** still applies on top of capture-group expansion: the
final replacement text (after `$1` substitution) gets re-cased to match
the casing of what was matched.

## Keyboard shortcuts

| Key | Action |
|---|---|
| `Enter` in Find field | Jump to next match |
| `Shift+Enter` in Find field | Jump to previous match |

No default hotkey is bound to open the panel. If you use this often, set
one under **Settings → Hotkeys → "Open find and replace panel"**.

## How preserve case works

For each match, the plugin inspects the casing of the matched text and
classifies it as one of:

- **lower** — all letters lowercase (`frisco`)
- **upper** — all letters uppercase (`FRISCO`)
- **title** — first letter uppercase, rest lowercase (`Frisco`)
- **mixed** — anything else (`FriSco`, `iPhone`) — left untouched, since
  there's no single sensible casing to infer

The replacement text is then re-cased to match that pattern before being
inserted. This happens independently for every match, so a single
Replace All pass correctly handles a term that appears in multiple casings
throughout the document.

## Known limitations

- Editor highlighting relies on reaching into CodeMirror's `EditorView`
  through `editor.cm`, which is a common technique among Obsidian plugins
  but isn't part of Obsidian's officially documented public API. If a
  future Obsidian update changes this, highlighting may silently stop
  working — find/replace functionality itself does not depend on it and
  will continue to work normally.
- "Whole word" uses standard `\b` word-boundary matching, which can behave
  unexpectedly around punctuation-adjacent terms (this matches the behavior
  of most editors' whole-word search, not a plugin-specific quirk).

## Project structure

```
src/
  replaceEngine.ts       Core find/replace logic: regex building, match
                          finding, case detection/preservation, capture
                          group expansion. No Obsidian dependencies —
                          pure functions, independently testable.
  highlightExtension.ts  CodeMirror 6 extension that paints match
                          highlights into the live editor.
  FindReplaceView.ts     The sidebar ItemView: UI, state, wiring between
                          user input and the engine/highlighter.
  main.ts                Plugin entry point: registers the view, the
                          editor extension, the ribbon icon, and the
                          command palette entry.
```

## License

GNU AFFERO GENERAL PUBLIC LICENSE
Version 3, 19 November 2007
