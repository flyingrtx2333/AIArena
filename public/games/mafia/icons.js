const paths = {
  clock: 'M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18M12 7v5l3 2',
  camera: 'M4 5h10q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2zm12 5 6-4v12l-6-4M6 9h3',
  wolf: 'M2 3l6 3 4-1 4 1 6-3-1 9 1 2-5 3-5 5-5-5-5-3 1-2z M2 3l6 8 4 10 4-10 6-8M5 11l4 2m10-2-4 2M10 18h4',
  book: 'M12 6Q6 3 2 5v14q4-2 10 1 6-3 10-1V5q-4-2-10 1v14',
  history: 'M3 11a9 9 0 1 1 2 7M3 4v7h7m2-4v6l4 2',
  chart: 'M4 20v-7m5 7V5m6 15V9m5 11V3',
  models: 'M3 6h5m4 0h9M3 18h10m4 0h4M8 6a2 2 0 1 1 4 0 2 2 0 1 1-4 0m5 12a2 2 0 1 1 4 0 2 2 0 1 1-4 0',
  plus: 'M12 4v16M4 12h16',
  first: 'M5 5v14M19 5 8 12l11 7z', last: 'M19 5v14M5 5l11 7-11 7z',
  back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7',
  play: 'M6 3v18l14-9z', pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  volume: 'M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
  muted: 'M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6',
  eye: 'M2 12Q12-4 22 12 12 28 2 12zm7 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  mask: 'M2 6q10 5 20 0l-1 9q-4 5-9 0-5 5-9 0zM6 11l3 1m6 0 3-1',
  people: 'M3 20v-2a6 5 0 0 1 12 0v2 M5 7a4 4 0 1 1 8 0 4 4 0 1 1-8 0m12-3q5 3 0 6m0 3q5 1 4 7',
  chat: 'M5 3h14q2 0 2 2v11q0 2-2 2h-9l-6 4v-4q-2 0-2-2V5q0-2 3-2M7 9h10M7 13h6',
  vote: 'M10 3h4v11h-4zM4 15v6h16v-6M7 18v-5H3v5zm10 0v-8h4v8z',
  moon: 'M18 17A9 9 0 0 1 8 4a9 9 0 1 0 10 13zM16 2l1 4 4 1-4 1-1 4-1-4-4-1 4-1z',
  sun: 'M6 12a6 6 0 1 1 12 0 6 6 0 1 1-12 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
  crown: 'M3 6l5 5 4-8 4 8 5-5-2 11H5zM6 21h12',
  bolt: 'M14 2 4 14h7l-1 8 10-12h-7z',
  speech: 'M9 4v16m-4-12v8m8-14v20m4-15v10m4-7v4M1 11v2',
  shuffle: 'M3 6h3q4 0 6 6t6 6h3m-3 3 3-3-3-3M3 18h3q2 0 4-3m4-6q2-3 4-3h3m-3-3 3 3-3 3',
  dagger: 'M3 21l6-6m-4-3 7 7M8 14 18 3l4-1-1 4-11 10',
}
export function icon(name) {
  const fill = ['play', 'pause'].includes(name) ? 'currentColor' : 'none'
  return `<svg class="glyph" viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`
}

for (const node of document.querySelectorAll('[data-icon]')) {
  node.insertAdjacentHTML('afterbegin', icon(node.dataset.icon))
  if (node.title) node.setAttribute('aria-label', node.title)
}
