// The saved data (library.json) and the small pure functions that change it.
// Kept free of DOM code so library.test.ts can run it under plain Node.

// What we keep about a song. No stream URL on purpose: those expire,
// so we ask yt-dlp for a fresh one every time we play (see `resolve` in main.rs).
export interface Track {
  id: string; // YouTube video id
  title: string;
  artist: string;
  thumbnail: string;
  duration: number; // seconds
}

// Favorites is just a playlist with a fixed id, so imported playlists (milestone 5)
// are more entries in the same array: no migration needed.
export interface Playlist {
  id: string;
  name: string;
  trackIds: string[];
}

export interface Library {
  version: 1;
  tracks: Record<string, Track>; // every track once, by id; lists below hold ids
  queue: string[];
  current: number; // index into queue, -1 = nothing selected
  playlists: Playlist[];
}

export const FAVORITES = "favorites";

export function emptyLibrary(): Library {
  return { version: 1, tracks: {}, queue: [], current: -1, playlists: [{ id: FAVORITES, name: "Favorites", trackIds: [] }] };
}

// Fill in anything missing from an older or hand-edited file.
export function normalize(raw: any): Library {
  const lib = { ...emptyLibrary(), ...(raw ?? {}) } as Library;
  if (!lib.playlists.some((p) => p.id === FAVORITES)) lib.playlists.unshift(emptyLibrary().playlists[0]);
  lib.queue = lib.queue.filter((id) => lib.tracks[id]);
  if (lib.current >= lib.queue.length) lib.current = lib.queue.length - 1;
  return lib;
}

export const favorites = (lib: Library) => lib.playlists.find((p) => p.id === FAVORITES)!;
export const isFavorite = (lib: Library, id: string) => favorites(lib).trackIds.includes(id);

export function toggleFavorite(lib: Library, id: string) {
  const fav = favorites(lib);
  fav.trackIds = isFavorite(lib, id) ? fav.trackIds.filter((x) => x !== id) : [...fav.trackIds, id];
}

// Move a queue entry, keeping `current` on the same song.
export function moveItem(lib: Library, from: number, to: number) {
  if (to < 0 || to >= lib.queue.length || from === to) return;
  const [id] = lib.queue.splice(from, 1);
  lib.queue.splice(to, 0, id);
  if (lib.current === from) lib.current = to;
  else if (from < lib.current && to >= lib.current) lib.current--;
  else if (from > lib.current && to <= lib.current) lib.current++;
}

// Remove a queue entry. If it was the current one, `current` now points at the
// song that came after it (or the new last song).
export function removeItem(lib: Library, i: number) {
  lib.queue.splice(i, 1);
  if (i < lib.current || lib.current >= lib.queue.length) lib.current--;
}

// Save an imported playlist. Importing the same one again replaces it (same YouTube id).
export function upsertPlaylist(lib: Library, id: string, name: string, tracks: Track[]) {
  for (const t of tracks) lib.tracks[t.id] = t;
  const p = { id, name, trackIds: tracks.map((t) => t.id) };
  const i = lib.playlists.findIndex((x) => x.id === id);
  if (i >= 0) lib.playlists[i] = p;
  else lib.playlists.push(p);
}

export function deletePlaylist(lib: Library, id: string) {
  if (id !== FAVORITES) lib.playlists = lib.playlists.filter((p) => p.id !== id);
}

// Forget tracks nothing points to any more, so the file doesn't grow forever.
export function prune(lib: Library) {
  const used = new Set([...lib.queue, ...lib.playlists.flatMap((p) => p.trackIds)]);
  for (const id of Object.keys(lib.tracks)) if (!used.has(id)) delete lib.tracks[id];
}
