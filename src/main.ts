import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { startSpectrum } from "./spectrum";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { icon, drawIcons } from "./icons";
import {
  type Library, type Track, emptyLibrary, normalize, favorites, isFavorite,
  toggleFavorite, moveItem, removeItem, prune, upsertPlaylist, deletePlaylist, FAVORITES,
} from "./library";

// What the Rust `resolve` command returns: the track plus a short-lived URL.
interface Resolved extends Track {
  stream_url: string;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const audio = $<HTMLAudioElement>("audio");
const form = $<HTMLFormElement>("link-form");
const link = $<HTMLInputElement>("link");
const cover = $<HTMLImageElement>("cover");
const title = $("title");
const artist = $("artist");
const seek = $<HTMLInputElement>("seek");
const now = $("now");
const trackno = $("trackno");
// LCD time: what's left of the song, like "-2:21".
const remaining = (pos: number) => `-${fmt(Math.max(0, Number(seek.max) - pos))}`;
const play = $<HTMLButtonElement>("play");
const prevBtn = $<HTMLButtonElement>("prev");
const nextBtn = $<HTMLButtonElement>("next");
const favBtn = $<HTMLButtonElement>("fav");
const volume = $<HTMLInputElement>("volume");
const status = $("status");
const upnext = $("upnext");

// The title and "next: …" scroll like a car radio when too long (the animation itself is CSS).
// The text is written twice; the copies slide left together, so the loop has no jump.
function setTicker(el: HTMLElement, text: string) {
  if (el.dataset.text === text) return; // same text: don't restart the scroll
  el.dataset.text = text;
  el.replaceChildren(...[text, text].map((t) => Object.assign(document.createElement("span"), { textContent: t })));
  fitTicker(el);
}
function fitTicker(el: HTMLElement) {
  el.classList.remove("ticker");
  const w = (el.firstChild as HTMLElement | null)?.offsetWidth ?? 0;
  if (w <= el.clientWidth) return;
  el.style.setProperty("--dur", `${w / 30 + 1}s`); // ~30 px per second
  el.classList.add("ticker");
}
// Re-check when a box changes size, e.g. "next: …" reappearing after a status message.
const tickers = new ResizeObserver((entries) => entries.forEach((e) => fitTicker(e.target as HTMLElement)));
tickers.observe(title);
tickers.observe(upnext);

// Messages in the info bar fade back to "next: …" after a few seconds.
// Errors and "in progress…" messages stay until something replaces them.
let clearTimer = 0;
new MutationObserver(() => {
  clearTimeout(clearTimer);
  const msg = status.textContent ?? "";
  if (msg && !msg.includes("…") && !/^(Oops|Couldn't|Update failed|Window error)/.test(msg)) {
    clearTimer = setTimeout(() => (status.textContent = ""), 4000);
  }
}).observe(status, { childList: true, characterData: true, subtree: true });
const list = $<HTMLOListElement>("list");
const empty = $("empty");
const viewTabs = $("view");
const total = $("total");
const addAllBtn = $<HTMLButtonElement>("add-all");
const deleteBtn = $<HTMLButtonElement>("delete-playlist");
const results = $<HTMLOListElement>("results");
const searchPanel = $("search-panel");

// 125 -> "2:05"
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

audio.volume = Number(volume.value);
drawIcons();

// --- Library: load once, save after every change -----------------------------
let lib: Library = emptyLibrary();
let view = "queue"; // what the list panel shows: "queue" or a playlist id (Favorites is a playlist too)
let loaded = false; // never save before loading worked, or we'd overwrite the file with an empty library

function save() {
  if (!loaded) return;
  if (!audio.paused) prefetchNext(); // the queue may have a new "next" song now
  prune(lib);
  invoke("save_library", { json: JSON.stringify(lib) }).catch((e) => (status.textContent = `Couldn't save: ${e}`));
}

const currentTrack = () => (lib.current >= 0 ? lib.tracks[lib.queue[lib.current]] : undefined);

// --- Stream URLs: kept in memory only, reused while fresh ---------------------
// yt-dlp takes ~5 s per lookup, so we remember each answer. YouTube URLs live 6 h;
// we reuse them for 5 h. Never saved to disk (they'd be dead next time anyway).
const FRESH_MS = 5 * 60 * 60 * 1000;
const streams = new Map<string, { url: Promise<string>; at: number }>();

function streamFor(id: string): Promise<string> {
  const hit = streams.get(id);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.url; // may still be in flight: we just wait for the same lookup
  const url = invoke<Resolved>("resolve", { url: `https://www.youtube.com/watch?v=${id}` }).then((r) => r.stream_url);
  url.catch(() => streams.delete(id)); // failed lookups aren't remembered
  streams.set(id, { url, at: Date.now() });
  return url;
}

// Loop button cycles: "off" → "all" (the queue starts over at the end) → "one" (repeat this song).
type LoopMode = "off" | "all" | "one";
let loopMode: LoopMode = "off";

// Index of the song after this one, or -1 if the queue just ends.
const nextIndex = () =>
  lib.current < lib.queue.length - 1 ? lib.current + 1 : loopMode === "all" && lib.queue.length ? 0 : -1;

// Look up the next song while this one plays, so ⏭ / auto-next start instantly.
function prefetchNext() {
  const id = lib.queue[nextIndex()];
  if (id) streamFor(id).catch(() => {}); // errors show up later, if the user actually plays it
}

// --- Playing ---------------------------------------------------------------
// Bumped on every play request, so a slow yt-dlp answer for an old click is ignored.
let playToken = 0;

async function playAt(i: number) {
  const token = ++playToken;
  lib.current = i;
  save();
  render();
  const t = currentTrack()!;
  try {
    status.textContent = "Fetching… ♪";
    const streamUrl = await streamFor(t.id);
    if (token !== playToken) return; // user picked another song meanwhile
    // Played through our own relay (Rust, stream://) so the spectrum may read the sound.
    audio.src = convertFileSrc("", "stream") + "?u=" + encodeURIComponent(streamUrl);
    await audio.play();
    status.textContent = "";
    prefetchNext();
  } catch (err) {
    if (token === playToken) status.textContent = `Oops: ${err}`;
  }
}

function stop() {
  playToken++;
  audio.pause();
  audio.removeAttribute("src");
  audio.load(); // actually drops the stream
}

const playPause = () => {
  if (audio.getAttribute("src")) audio.paused ? audio.play() : audio.pause();
  else if (lib.current >= 0) playAt(lib.current);
};
const next = () => {
  const n = nextIndex();
  if (n >= 0) playAt(n);
};
const prev = () => {
  if (audio.currentTime > 3 || lib.current <= 0) audio.currentTime = 0; // like most players: restart first
  else playAt(lib.current - 1);
};

// Add songs to the end of the queue; start playing the first one if nothing is playing.
function enqueue(tracks: Track[]) {
  if (!tracks.length) return;
  for (const t of tracks) lib.tracks[t.id] = t;
  const first = lib.queue.length;
  lib.queue.push(...tracks.map((t) => t.id));
  if (audio.paused) playAt(first);
  else {
    status.textContent = tracks.length > 1 ? `Added ${tracks.length} songs to queue ♪` : "Added to queue ♪";
    save();
    render();
  }
}

// What the Rust `list` command returns: search results or a playlist.
interface Listing {
  id: string;
  title: string;
  tracks: Track[];
}

// A playlist link has `list=` but no `v=` (a video inside a playlist is just that video).
const isPlaylistUrl = (u: URL) => u.searchParams.has("list") && !u.searchParams.has("v");

// --- Search panel: words -> results list, video link -> play, playlist link -> import --------
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = link.value.trim();
  // Only http(s) links count as links; "niki: summertime" is a search.
  const url = /^https?:\/\/\S+$/i.test(text) ? new URL(text) : null;
  form.classList.add("busy");
  try {
    if (!url) {
      status.textContent = "Searching…";
      const found = await invoke<Listing>("list", { url: `ytsearch10:${text}` });
      renderResults(found.tracks);
      status.textContent = found.tracks.length ? "" : "No results";
    } else if (isPlaylistUrl(url)) {
      status.textContent = "Importing playlist…";
      const p = await invoke<Listing>("list", { url: text });
      upsertPlaylist(lib, p.id, p.title || "Playlist", p.tracks);
      view = p.id; // show it right away in the list panel
      save();
      render();
      togglePanel(searchBtn, searchPanel, false);
      togglePanel(queueBtn, queuePanel, true);
      status.textContent = `Imported ${p.tracks.length} songs from “${p.title}”`;
    } else {
      status.textContent = "Fetching… ♪";
      const { stream_url, ...track } = await invoke<Resolved>("resolve", { url: text });
      streams.set(track.id, { url: Promise.resolve(stream_url), at: Date.now() });
      togglePanel(searchBtn, searchPanel, false); // back to the small player
      enqueue([track]);
    }
    link.value = "";
  } catch (err) {
    status.textContent = `Oops: ${err}`;
  } finally {
    form.classList.remove("busy");
  }
});

// Click a result to add it; that ends the search and folds the panel away.
function renderResults(tracks: Track[]) {
  results.replaceChildren(
    ...tracks.map((t) => {
      const li = document.createElement("li");
      const main = trackButton(t, `Add ${t.title} to queue`, () => {
        results.replaceChildren();
        togglePanel(searchBtn, searchPanel, false);
        enqueue([t]);
      });
      li.append(main);
      return li;
    }),
  );
}

// --- Drawing ----------------------------------------------------------------
function render() {
  const t = currentTrack();
  setTicker(title, t?.title ?? "Nothing playing yet");
  artist.textContent = t?.artist ?? "search to add a song";
  cover.hidden = !t?.thumbnail;
  if (t && cover.src !== t.thumbnail) cover.src = t.thumbnail;
  seek.max = String(t?.duration ?? 0);
  now.textContent = remaining(audio.currentTime);
  const pad = (n: number) => String(n).padStart(2, "0");
  trackno.textContent = t ? `track ${pad(lib.current + 1)}/${pad(lib.queue.length)}` : "track --/--";
  play.disabled = !t;
  prevBtn.disabled = !t;
  const n = nextIndex();
  nextBtn.disabled = n < 0;
  // Info bar text when there's no message (see style.css: a message hides this).
  setTicker(upnext, !t ? "" : loopMode === "one" ? "on repeat" : n >= 0 ? `next: ${lib.tracks[lib.queue[n]].title}` : "end of queue");
  favBtn.disabled = !t;
  const fav = !!t && isFavorite(lib, t.id);
  favBtn.setAttribute("aria-pressed", String(fav));
  favBtn.setAttribute("aria-label", fav ? "Remove from favorites" : "Add to favorites");

  // System "now playing" panel + media keys (Windows SMTC, macOS Now Playing).
  if ("mediaSession" in navigator && t) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title,
      artist: t.artist,
      artwork: t.thumbnail ? [{ src: t.thumbnail }] : [],
    });
  }
  renderList();
}

// A small icon button for list rows.
function iconBtn(name: string, label: string, onClick: () => void, disabled = false, pressed?: boolean) {
  const b = document.createElement("button");
  b.className = "icon";
  b.innerHTML = icon(name);
  if (pressed !== undefined) b.setAttribute("aria-pressed", String(pressed));
  b.setAttribute("aria-label", label);
  b.disabled = disabled;
  b.addEventListener("click", onClick);
  return b;
}

// A list row's main button, one line like an LCD tracklist: "01  Title · artist   2:51".
function trackButton(t: Track, label: string, onClick: () => void, no?: string) {
  const main = document.createElement("button");
  main.className = "row";
  main.setAttribute("aria-label", label);
  // Small helper; textContent (never innerHTML), so a weird video title can't inject HTML.
  const el = (tag: string, cls: string, text: string) => Object.assign(document.createElement(tag), { className: cls, textContent: text });
  const name = el("span", "name", t.title);
  name.append(el("small", "", ` · ${t.artist}`));
  if (no) main.append(el("span", "no", no));
  main.append(name, el("span", "dur", t.duration ? fmt(t.duration) : ""));
  main.addEventListener("click", onClick);
  return main;
}

// Whole list redrawn on each change: simple, and fast enough for a few hundred songs.
function renderList() {
  // The tabs: Queue, then Favorites and imported playlists, each with its song count.
  if (view !== "queue" && !lib.playlists.some((p) => p.id === view)) view = "queue"; // deleted
  const tabs = [["queue", `Queue ${lib.queue.length}`], ...lib.playlists.map((p) => [p.id, `${p.name} ${p.trackIds.length}`])];
  viewTabs.replaceChildren(
    ...tabs.map(([id, text]) => {
      const b = Object.assign(document.createElement("button"), { className: "tab", textContent: text });
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(id === view));
      b.addEventListener("click", () => { view = id; renderList(); });
      return b;
    }),
  );
  const playlist = lib.playlists.find((p) => p.id === view);
  addAllBtn.hidden = !playlist?.trackIds.length;
  deleteBtn.hidden = !playlist || playlist.id === FAVORITES;
  deleteBtn.textContent = "Delete";

  const ids = playlist ? playlist.trackIds : lib.queue;
  const secs = ids.reduce((sum, id) => sum + (lib.tracks[id].duration ?? 0), 0);
  total.textContent = ids.length ? `${ids.length} song${ids.length > 1 ? "s" : ""} · ${fmt(secs)}` : "";
  empty.textContent = ids.length ? "" : view === "queue" ? "Queue is empty" : view === FAVORITES ? "No favorites yet" : "Empty playlist";

  list.replaceChildren(
    ...ids.map((id, i) => {
      const t = lib.tracks[id];
      const li = document.createElement("li");

      if (view === "queue") {
        li.classList.toggle("current", i === lib.current);
        const no = i === lib.current ? "▶" : String(i + 1).padStart(2, "0");
        const main = trackButton(t, `Play ${t.title}`, () => playAt(i), no);
        const change = (fn: () => void) => () => { fn(); save(); render(); };
        li.append(
          main,
          iconBtn("heart", "Toggle favorite", change(() => toggleFavorite(lib, id)), false, isFavorite(lib, id)),
          iconBtn("up", "Move up", change(() => moveItem(lib, i, i - 1)), i === 0),
          iconBtn("down", "Move down", change(() => moveItem(lib, i, i + 1)), i === ids.length - 1),
          iconBtn("x", "Remove from queue", () => {
            const wasCurrent = i === lib.current;
            removeItem(lib, i);
            if (wasCurrent) stop();
            save();
            render();
          }),
        );
      } else {
        // Favorites or a playlist: click to add to the queue, heart to (un)favorite.
        li.append(
          trackButton(t, `Add ${t.title} to queue`, () => enqueue([t])),
          iconBtn("heart", "Toggle favorite", () => { toggleFavorite(lib, id); save(); render(); }, false, isFavorite(lib, id)),
        );
      }
      return li;
    }),
  );
}

addAllBtn.addEventListener("click", () => {
  const p = lib.playlists.find((x) => x.id === view);
  if (p) enqueue(p.trackIds.map((id) => lib.tracks[id]));
});
// Two clicks to delete: the first one turns the button into "Sure?".
deleteBtn.addEventListener("click", () => {
  if (deleteBtn.textContent !== "Sure?") {
    deleteBtn.textContent = "Sure?";
    return;
  }
  deletePlaylist(lib, view); // songs already in the queue stay
  save();
  render();
});

// --- Controls ---------------------------------------------------------------
play.addEventListener("click", playPause);
nextBtn.addEventListener("click", next);
prevBtn.addEventListener("click", prev);
favBtn.addEventListener("click", () => {
  const t = currentTrack();
  if (t) { toggleFavorite(lib, t.id); save(); render(); }
});
const loopBtn = $<HTMLButtonElement>("loop");
const LOOP_LABELS: Record<LoopMode, string> = { off: "Repeat: off", all: "Repeat: whole queue", one: "Repeat: this song" };
function setLoop(mode: LoopMode, announce = true) {
  loopMode = mode;
  audio.loop = mode === "one"; // the <audio> element repeats the song by itself (and never fires "ended")
  loopBtn.innerHTML = icon(mode === "one" ? "loop-one" : "loop");
  loopBtn.setAttribute("aria-pressed", String(mode !== "off"));
  loopBtn.setAttribute("aria-label", LOOP_LABELS[mode]);
  localStorage.setItem("loop", mode);
  if (announce) status.textContent = LOOP_LABELS[mode];
  render(); // "next" button + info bar depend on the mode
  prefetchNext();
}
loopBtn.addEventListener("click", () => setLoop(loopMode === "off" ? "all" : loopMode === "all" ? "one" : "off"));
const savedLoop = localStorage.getItem("loop");
setLoop(savedLoop === "1" ? "one" : savedLoop === "all" || savedLoop === "one" ? savedLoop : "off", false); // "1" = older "repeat song" setting


startSpectrum(audio, document.querySelector<HTMLCanvasElement>("#spectrum")!);

// The <audio> element is the source of truth for play/pause; the UI follows its events.
audio.addEventListener("play", () => setPlaying(true));
audio.addEventListener("pause", () => setPlaying(false));
audio.addEventListener("ended", () => {
  setPlaying(false);
  next();
});
function setPlaying(on: boolean) {
  play.innerHTML = icon(on ? "pause" : "play");
  play.setAttribute("aria-label", on ? "Pause" : "Play");
  document.body.classList.toggle("playing", on);
}

// timeupdate fires ~4×/s and only while playing, so idle CPU stays at zero.
audio.addEventListener("timeupdate", () => {
  if (!seeking) seek.value = String(audio.currentTime);
  now.textContent = remaining(audio.currentTime);
});
audio.addEventListener("error", () => {
  if (audio.getAttribute("src")) status.textContent = "Couldn't play this stream. Press play to try again.";
  audio.removeAttribute("src"); // so the next play fetches a fresh URL...
  const t = currentTrack();
  if (t) streams.delete(t.id); // ...instead of reusing the broken one
});

// Don't let timeupdate fight the user's thumb while dragging.
let seeking = false;
seek.addEventListener("input", () => {
  seeking = true;
  now.textContent = remaining(Number(seek.value));
});
seek.addEventListener("change", () => {
  audio.currentTime = Number(seek.value);
  seeking = false;
});

volume.addEventListener("input", () => (audio.volume = Number(volume.value)));

// --- Keyboard: space = play/pause, ←/→ = seek 5 s, ↑/↓ = volume -------------
document.addEventListener("keydown", (e) => {
  if (e.target === link) return; // typing a link, leave keys alone
  const nudgeVolume = (d: number) => {
    audio.volume = Math.min(1, Math.max(0, audio.volume + d));
    volume.value = String(audio.volume);
  };
  switch (e.key) {
    case " ": playPause(); break;
    case "ArrowLeft": audio.currentTime = Math.max(0, audio.currentTime - 5); break;
    case "ArrowRight": audio.currentTime += 5; break;
    case "ArrowUp": nudgeVolume(0.05); break;
    case "ArrowDown": nudgeVolume(-0.05); break;
    default: return;
  }
  e.preventDefault(); // stop space from "clicking" the focused button / arrows from moving sliders twice
});

// Media keys on the keyboard / system panel.
if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("play", () => playPause());
  navigator.mediaSession.setActionHandler("pause", () => audio.pause());
  navigator.mediaSession.setActionHandler("nexttrack", () => next());
  navigator.mediaSession.setActionHandler("previoustrack", () => prev());
  navigator.mediaSession.setActionHandler("seekto", (d) => (audio.currentTime = d.seekTime ?? 0));
}

// --- Window: always compact, grows to fit the open panels ----------------------
// Sizes are logical pixels (= CSS pixels), the OS scales them for HiDPI / Retina screens.
const win = getCurrentWindow();
const card = $("card");
const searchBtn = $<HTMLButtonElement>("search-btn");
const queueBtn = $<HTMLButtonElement>("queue-btn");
const queuePanel = $("queue-panel");
const pinBtn = $<HTMLButtonElement>("pin");
const WIDTH = 440;

// Whenever the content changes height (a panel opens/closes), resize the window to match.
// ResizeObserver only fires on actual changes, so this costs nothing while idle.
new ResizeObserver(() => {
  win.setSize(new LogicalSize(WIDTH, Math.ceil(card.getBoundingClientRect().height)))
    .catch((e) => (status.textContent = `Window error: ${e}`));
}).observe(card);

// No title bar: drag the window by any empty spot, and our own minimize / close keys.
card.addEventListener("mousedown", (e) => {
  const t = e.target as HTMLElement;
  if (e.button === 0 && !t.closest("button, input, select, a, li, canvas")) win.startDragging();
});
$("min").addEventListener("click", () => win.minimize());
$("close").addEventListener("click", () => win.close());

// Paint the native window in the theme's background, so growing it (opening a panel) shows
// our colour for a frame instead of flashing white before the page catches up.
const paintBg = () =>
  getCurrentWebviewWindow().setBackgroundColor(getComputedStyle(document.documentElement).getPropertyValue("--bg").trim()).catch(() => {});
paintBg();
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paintBg);

// Show/hide a panel and keep its button's pressed look in sync.
function togglePanel(btn: HTMLButtonElement, panel: HTMLElement, open = panel.hidden) {
  panel.hidden = !open;
  btn.setAttribute("aria-expanded", String(open));
}
searchBtn.addEventListener("click", () => {
  togglePanel(searchBtn, searchPanel);
  if (!searchPanel.hidden) link.focus();
});
queueBtn.addEventListener("click", () => togglePanel(queueBtn, queuePanel));
link.addEventListener("keydown", (e) => e.key === "Escape" && togglePanel(searchBtn, searchPanel, false));

pinBtn.addEventListener("click", async () => {
  const on = localStorage.getItem("onTop") !== "1";
  localStorage.setItem("onTop", on ? "1" : "");
  pinBtn.setAttribute("aria-pressed", String(on));
  await win.setAlwaysOnTop(on).catch((e) => (status.textContent = `Window error: ${e}`));
});
if (localStorage.getItem("onTop") === "1") {
  pinBtn.setAttribute("aria-pressed", "true");
  win.setAlwaysOnTop(true).catch(() => {});
}

// --- yt-dlp updater ---------------------------------------------------------------
// YouTube changes often and old yt-dlp versions stop working, so we update it
// once a day in the background, plus an Update button in the list panel.
const ytv = $("ytv");
const updateBtn = $<HTMLButtonElement>("update");
const DAY_MS = 24 * 60 * 60 * 1000;

async function updateYtdlp(quietly: boolean) {
  const before = ytv.textContent;
  updateBtn.disabled = true;
  updateBtn.textContent = "Updating…";
  try {
    const v = await invoke<string>("update_ytdlp");
    ytv.textContent = v;
    localStorage.setItem("ytdlpChecked", String(Date.now()));
    if (v !== before) status.textContent = `yt-dlp updated to ${v}`;
    else if (!quietly) status.textContent = "yt-dlp is up to date";
  } catch (e) {
    if (!quietly) status.textContent = `Update failed: ${e}`; // background check: try again next launch
  } finally {
    updateBtn.disabled = false;
    updateBtn.textContent = "Update";
  }
}
updateBtn.addEventListener("click", () => updateYtdlp(false));

invoke<string>("ytdlp_version")
  .then((v) => (ytv.textContent = v))
  .catch(() => {})
  .then(() => {
    if (Date.now() - Number(localStorage.getItem("ytdlpChecked") ?? 0) > DAY_MS) updateYtdlp(true);
  });

// --- Start: restore the saved queue (paused; press play to resume) ------------
invoke<string | null>("load_library")
  .then((json) => {
    if (json) lib = normalize(JSON.parse(json));
    loaded = true;
  })
  .catch((e) => (status.textContent = `Couldn't load your library: ${e}`))
  .finally(render);
