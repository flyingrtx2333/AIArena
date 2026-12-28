// A repertory of six ink portraits, keyed to characters rather than shuffled seats.
const heads = [
  // Newspaper cap
  'M28 52Q26 18 55 17Q78 10 93 35L107 43L81 49L56 47L38 66L27 62Z',
  // Pinned waves
  'M31 78C1 82 10 54 24 54C16 17 50 8 65 14Q96 14 88 45Q88 29 66 36Q72 54 54 67L50 80Z',
  // Wide brim
  'M14 48L32 39L36 18Q38 11 54 14L72 10Q80 10 86 34L111 42Q104 47 60 48Z',
  // Detective bob
  'M27 89Q31 76 25 54Q18 13 53 13Q86 9 90 46L82 42L75 31L70 45L60 48Q52 69 57 84L40 90Z',
  // Work jacket
  'M27 59L22 49L25 38L22 33L30 34L24 23L36 26L34 18L46 21L44 13L58 17L69 11L67 16L79 13L90 27L83 40L57 44L42 64Z',
  // Swept fringe
  'M27 61Q18 32 34 21Q58 4 73 22Q92 9 93 30L79 44L68 37L53 52L51 68L40 59L42 75Z',
]
const accents = [
  'M30 42L86 35M69 18L75 34', 'M46 29Q70 15 84 30M35 67Q59 61 61 37M54 65V78',
  'M32 38L86 34M38 18L60 20L71 13', 'M39 30Q27 53 38 78M48 24Q36 47 46 64',
  'M81 58L93 60M61 50L72 54M78 51a7 7 0 1 1-1 0', 'M40 36Q45 22 68 24M50 37L76 23',
]
const cast = {
  fog:['祝青','林鹭','陈屿','温岚','方渡','余汐'],
  rail:['季霜','苏婉','贺川','许宁','曹野','沈砚'],
  snow:['何铎','齐雁','唐川','顾弦','孟冬','柳荻'],
}
const colors = ['#7cb8bd','#e79c78','#98abcb','#d3bd8d','#93b6a2','#b8a2ba']

export function likeness(key, name) {
  const i=cast[key].indexOf(name)
  const face=i===1||i===3||i===5
  return `<svg viewBox="0 0 120 128" class="silhouette" aria-hidden="true" style="color:${colors[i]}" preserveAspectRatio="xMidYMid slice">
    <path fill="currentColor" d="M0 0h120v128H0z"/>
    <circle fill="#fff2c8" opacity=".71" cx="${i%2?47:73}" cy="56" r="43"/>
    <path fill="#142432" opacity=".3" d="M0 89l19-12 15 5 6-7 30 12 12-5 14-9 4 6 20-12v61H0z"/>
    <g fill="#0d1921" transform="${i%2?'translate(120,0) scale(-1,1)':''}">
      <path d="M39 86V68C23 53 25 24 57 23Q83 23 83 50L92 63L84 65L83 69L79 71L82 73L80 79Q79 84 66 82L67 100Z"/>
      <path d="${heads[i]}"/>
      <path fill="currentColor" opacity=".76" d="M82 48L90 62L82 63L84 61Z M79 55L71 52L80 52Z M62 75L71 81L65 79L63 88Z"/>
      <path d="${face?'M-5 128L7 111L33 94L38 79L68 98L76 93L80 103L108 118L114 128Z':'M-7 128L2 104L31 93L24 71L70 92L74 86L84 104L108 111L121 128Z'}"/>
      <path fill="currentColor" d="${face?'M38 83L66 98L71 119L60 101Z M76 94L67 101L74 119Z':'M26 74L66 93L80 122L59 94Z M40 92L37 100L47 100L41 105L61 126L46 105L52 99L40 98Z M74 91L80 105L83 115Z'}"/>
      <path stroke="currentColor" stroke-width="1.6" fill="none" d="${accents[i]}"/>
    </g>
  </svg>`
}
