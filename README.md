# Perfectionist IDE

A high-stakes desktop code editor built with **Tauri v2**, **React**, **TypeScript**, and **Monaco Editor**.

If your code runs cleanly (`EXIT 0`), your source stays intact and your **Perfection Streak** increases. If your code crashes or exits with a non-zero status, **Perfectionist IDE permanently obfuscates the active file on disk and wipes your `Ctrl+Z` undo history**—forcing you to debug your own obfuscated code.

## Features

- **Punishing Execution Loop:** Clean runs preserve your code; any error obfuscates the active file on disk and clears Monaco's undo stack.
- **Difficulty Modes:**
  - **Mild (Minify):** Compacts code and mangles local identifiers.
  - **Strict (Obfuscate):** Full control-flow flattening, base64 string-array encoding, and hexadecimal identifier mangling (`javascript-obfuscator` for JS/TS, inline Python AST mangler for `.py`).
  - **Sudden Death:** Strict obfuscation, plus recursively obfuscating every sibling `.js`/`.ts`/`.py` file in your workspace on a non-zero exit.
- **Built-in Interactive Terminal:** Tabbed bottom panel with live **Problems** diagnostics, **Output** logs, and multi-session **Terminal** (`pwsh` / `sh`).
- **Workspace Explorer:** Pointer-based drag-and-drop hierarchy reordering, inline file/folder creation, rename (`F2`), and custom context menus.

## Download

Grab the latest standalone Windows executable (`perfectionist-ide.exe`) from the [Releases](../../releases) page.

> **Note:** Because the binary is unsigned, Windows Defender SmartScreen may show a prompt on first launch—click **More info → Run anyway**. Executing `.js`/`.ts` or `.py` files inside the IDE requires `node` or `python` on your `PATH`.

## Development

```bash
npm install
npm run tauri dev
```

To build a release executable:

```bash
npm run tauri build
```
