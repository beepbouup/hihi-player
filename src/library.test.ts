// Run with: node src/library.test.ts   (Node strips the types itself)
import assert from "node:assert/strict";
import { emptyLibrary, moveItem, normalize, prune, removeItem, toggleFavorite, isFavorite, upsertPlaylist, deletePlaylist } from "./library.ts";

const t = (id: string) => ({ id, title: id, artist: "", thumbnail: "", duration: 0 });
const make = (current: number) => {
  const lib = emptyLibrary();
  for (const id of ["a", "b", "c", "d"]) lib.tracks[id] = t(id);
  lib.queue = ["a", "b", "c", "d"];
  lib.current = current;
  return lib;
};

// moving keeps `current` on the same song
let lib = make(1); moveItem(lib, 1, 3); assert.equal(lib.queue[lib.current], "b");
lib = make(1); moveItem(lib, 0, 2); assert.equal(lib.queue[lib.current], "b");
lib = make(2); moveItem(lib, 3, 0); assert.equal(lib.queue[lib.current], "c");
lib = make(2); moveItem(lib, 0, -1); assert.deepEqual(lib.queue, ["a", "b", "c", "d"]); // out of range: no-op

// removing
lib = make(2); removeItem(lib, 0); assert.equal(lib.queue[lib.current], "c");
lib = make(2); removeItem(lib, 2); assert.equal(lib.queue[lib.current], "d"); // current removed -> next song
lib = make(3); removeItem(lib, 3); assert.equal(lib.current, 2);              // last removed -> new last
lib = make(0); lib.queue = ["a"]; removeItem(lib, 0); assert.equal(lib.current, -1);

// favorites + prune
lib = make(0); toggleFavorite(lib, "z"); lib.tracks.z = t("z"); lib.queue = ["a"];
prune(lib);
assert.deepEqual(Object.keys(lib.tracks).sort(), ["a", "z"]);
toggleFavorite(lib, "z"); assert.equal(isFavorite(lib, "z"), false);

// playlists: import, re-import replaces, delete (favorites can't be deleted)
lib = make(0);
upsertPlaylist(lib, "PL1", "Mix", [t("x"), t("y")]);
upsertPlaylist(lib, "PL1", "Mix v2", [t("y")]);
assert.equal(lib.playlists.length, 2);
assert.deepEqual(lib.playlists[1], { id: "PL1", name: "Mix v2", trackIds: ["y"] });
deletePlaylist(lib, "PL1");
deletePlaylist(lib, "favorites");
assert.deepEqual(lib.playlists.map((p) => p.id), ["favorites"]);

// normalize repairs old/odd files
const n = normalize({ tracks: { a: t("a") }, queue: ["a", "gone"], current: 5, playlists: [] });
assert.deepEqual(n.queue, ["a"]);
assert.equal(n.current, 0);
assert.ok(isFavorite(n, "a") === false && n.playlists[0].id === "favorites");

console.log("library tests passed");
