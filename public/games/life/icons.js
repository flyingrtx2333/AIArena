const paths = {
  back: 'M14 5l-7 7 7 7',
  coin: 'M12 2a10 10 0 1 0 .01 0ZM12 7v10m3-8h-4a1.5 1.5 0 1 0 0 3h2a1.5 1.5 0 1 1 0 3H9',
  sun: 'M12 6a6 6 0 1 0 .01 0ZM12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  moon: 'M20 14A9 9 0 0 1 10 3a9.4 9.4 0 1 0 10 11Z',
  pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
  play: 'M6 3.8v16.4L20 12Z',
  faster: 'M2.5 5v14l9-7zM12.5 5v14l9-7z',
  fastest: 'M1 6v12l6-6zM9 6v12l6-6zM17 6v12l6-6z',
  brush: 'M4 4h13v6H4zM17 7h3v6h-9v3M9.5 16h3v6h-3z',
  book: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  gear: 'M9 4l.7-2h4.6l.7 2 2 1 2-.3 2.5 4-1.5 1.7v3.2l1.5 1.7-2.5 4-2-.3-2 1-.7 2H9.7L9 20l-2-1-2 .3-2.5-4L4 13.6v-3.2L2.5 8.7l2.5-4L7 5zM12 8a4 4 0 1 0 .01 0Z',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  right: 'M4 15a8 8 0 1 0 1-8L3 10m0-6v6h6',
  home: 'M2 11l10-9 10 9M5 9v12h5v-7h4v7h5V9',
  close: 'M6 6l12 12M18 6 6 18',
  heart: 'M12 21 3.8 13C-2 6.8 6.1.1 12 6.5 18-.1 26 7 20.2 13Z',
  spark: 'M10 3Q11 12 19 13 11 14 10 22 9 14 1 13 9 12 10 3ZM19 2v6m-3-3h6',
  food: 'M4 3v6q3 4 6 0V3M7 3v18M19 21V3q-5 1-5 11h5',
  energy: 'M14 2 4 14h7l-1 8 10-12h-7z',
  clean: 'M12 2C11 5 5 10 5 14a7 7 0 1 0 14 0c0-4-6-9-7-12ZM9 14q0 3 3 3',
  joy: 'M12 2a10 10 0 1 0 .01 0ZM8 10v-1m8 1V9m-8 5q4 6 8 0',
  social: 'M8 4a3.5 3.5 0 1 0 .01 0ZM2 20v-2a6 6 0 0 1 12 0v2m1-16q6 3 0 7m2 2q5 1 5 7',
  art: 'M12 3a9 9 0 1 0 0 18c6 0 0-6 5-6 8 0 4-12-5-12ZM7 12h.3M10 8h.2M15 9h.3',
  desk: 'M3 4h18v13H3zM9 21h6M12 17v4',
  garden: 'M5 16C1 8 9 5 20 3c2 13-3 18-13 15m-4 4 11-12',
  arrow: 'M9 5l7 7-7 7',
}
const filled = new Set(['play', 'pause', 'faster', 'fastest', 'spark', 'heart', 'moon'])
export function icon(name) {
  return (
    '<svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="' +
    (filled.has(name) ? 1 : 2) +
    '" stroke-linecap="round" stroke-linejoin="round" fill="' +
    (filled.has(name) ? 'currentColor' : 'none') +
    '"><path ' +
    (name === 'left' ? 'transform="translate(24 0) scale(-1 1)"' : '') +
    ' d="' +
    (paths[name] || paths.right) +
    '"/></svg>'
  )
}
