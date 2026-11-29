# Cute Player — project brief

A minimal, cute desktop music player that plays the audio of YouTube links.
Must run on Windows and macOS (MacBook Air M1, 8 GB RAM) from one codebase.

## Top priority: low resource use
- Target < 120 MB RAM while playing, near-zero CPU when idle.
- No Electron. No embedded YouTube player or website. Audio only, never video.
- Small, dependency-light frontend (vanilla TS or Svelte, no heavy UI libraries).

## Stack
- Tauri 2 (Rust backend, HTML/CSS/TS frontend).
- yt-dlp + Deno bundled as sidecar binaries per platform (yt-dlp needs a JS runtime for YouTube).
- Playback: HTML <audio> element in the webview, streaming the audio-only URL.
  Prefer m4a/AAC (itag 140) for WebKit + WebView2 compatibility.
- Stream URLs expire: resolve a fresh URL at play time, never store them.
- Media Session API for media keys / system "now playing" (Windows SMTC; check macOS).

## Milestones
1. Paste a YouTube link → shows title, artist and thumbnail → plays audio.
   Play/pause, seek bar, volume.
2. Queue (add, reorder, remove, next/previous) + favorites, saved locally as JSON.
3. Compact mini-player mode (small, always-on-top option).
4. Built-in yt-dlp updater (YouTube breaks old versions often).
5. Later: YouTube search (ytsearch) and playlist import.
   Design the data model so playlists fit in without a migration.

## Look and feel
- Cute and minimal: soft pastel palette, rounded corners, gentle animations,
  light + dark themes. Calm, uncluttered; one main screen.
- Keyboard shortcuts: space = play/pause, arrows = seek/volume.

## Working rules
- Check RAM and CPU after each milestone and report the numbers.
- Keep the code simple and commented; I'm learning as we go.