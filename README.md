# hihi player

Tiny Tauri 2 desktop player for the audio of YouTube links. See `CLAUDE.md` for the brief.

## How it works
1. You paste a link → the frontend calls the Rust command `resolve` (`src-tauri/src/main.rs`).
2. Rust runs the bundled `yt-dlp` (with bundled `deno` as its JS runtime) and gets title, artist,
   thumbnail and a fresh m4a stream URL.
3. The frontend (`src/main.ts`) puts that URL into a plain `<audio>` element. No video, no YouTube page.

## yt-dlp updates
The app updates yt-dlp once a day (and via the Update button in the list panel) using `yt-dlp -U`.
The data folder keeps its first name, `app.cuteplayer` (renaming it would lose your library).
The updated copy lives in the app data folder (`%APPDATA%\app.cuteplayer\` / `~/Library/Application Support/app.cuteplayer/`)
and is used instead of the bundled one. Delete it to go back to the bundled version.

## Run
```
npm install
npm run tauri dev
```

## Sidecar binaries (not in git, too big)
Put them in `src-tauri/binaries/`, named with the Rust target triple:

| Platform | Files |
|---|---|
| Windows | `yt-dlp-x86_64-pc-windows-msvc.exe`, `deno-x86_64-pc-windows-msvc.exe` |
| Mac M1  | `yt-dlp-aarch64-apple-darwin` (from `yt-dlp_macos`), `deno-aarch64-apple-darwin` |

Get them from the yt-dlp and Deno GitHub releases.
