// Line icons (paths from Tabler Icons, MIT licence), drawn with the text color so they
// look the same on Windows and macOS (emoji don't) and follow light/dark mode.
const paths: Record<string, string> = {
  play: '<path d="M7 4v16l13 -8z"/>',
  pause: '<path d="M6 5h4v14h-4z"/><path d="M14 5h4v14h-4z"/>',
  prev: '<path d="M20 5v14l-12 -7z"/><path d="M4 5v14"/>',
  next: '<path d="M4 5v14l12 -7z"/><path d="M20 5v14"/>',
  heart: '<path d="M19.5 12.572l-7.5 7.428l-7.5 -7.428a5 5 0 1 1 7.5 -6.566a5 5 0 1 1 7.5 6.572"/>',
  loop: '<path d="M4 12v-3a3 3 0 0 1 3 -3h13m-3 -3l3 3l-3 3"/><path d="M20 12v3a3 3 0 0 1 -3 3h-13m3 3l-3 -3l3 -3"/>',
  "loop-one": '<path d="M4 12v-3a3 3 0 0 1 3 -3h13m-3 -3l3 3l-3 3"/><path d="M20 12v3a3 3 0 0 1 -3 3h-13m3 3l-3 -3l3 -3"/><path d="M11 11l1 -1v4"/>',
  search: '<circle cx="10" cy="10" r="7"/><path d="M21 21l-6 -6"/>',
  list: '<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>',
  pin: '<path d="M15 4.5l-4 4l-4 1.5l-1.5 1.5l7 7l1.5 -1.5l1.5 -4l4 -4"/><path d="M9 15l-4.5 4.5"/><path d="M14.5 4l5.5 5.5"/>',
  volume: '<path d="M15 8a5 5 0 0 1 0 8"/><path d="M6 15h-2a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h2l3.5 -4.5a.8 .8 0 0 1 1.5 .5v14a.8 .8 0 0 1 -1.5 .5l-3.5 -4.5"/>',
  up: '<path d="M6 15l6 -6l6 6"/>',
  down: '<path d="M6 9l6 6l6 -6"/>',
  minus: '<path d="M5 12h14"/>',
  x: '<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>',
  go: '<path d="M5 12h14"/><path d="M13 18l6 -6"/><path d="M13 6l6 6"/>',
  music: '<circle cx="6" cy="17" r="3"/><circle cx="16" cy="17" r="3"/><path d="M9 17v-13h10v13"/><path d="M9 8h10"/>',
};

export const icon = (name: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;

// Fill every <... data-icon="name"> in the page with its icon.
export function drawIcons(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>("[data-icon]").forEach((el) => (el.innerHTML = icon(el.dataset.icon!)));
}
