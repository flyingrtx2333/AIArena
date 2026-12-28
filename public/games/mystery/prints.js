import { escHtml as esc } from '/shared/providers-modal.js'

const paths = {
  case:'M3 5l9-4 9 4v14l-9 4-9-4zM12 5a3 3 0 0 1 1 5.8l1.3 6.2H9.7l1.3-6.2A3 3 0 0 1 12 5ZM6 7v9m12-9v9',
  book:'M12 6Q6 3 2 5v14q4-2 10 1 6-3 10-1V5q-4-2-10 1v14M5 9h4m6 0h4',
  note:'M4 4h16v18H4zM8 2v4m8-4v4M8 11h8m-8 4h6',
  grid:'M3 4h5v16H3zM8 4h5v16H8zM14 5l4-1 4 15-4 1z',
  history:'M3 11a9 9 0 1 1 2 7M3 4v7h7m2-4v6l4 2',
  chart:'M4 20v-7m5 7V5m6 15V9m5 11V3',
  plus:'M12 4v16M4 12h16',
  close:'M5 5l14 14M19 5 5 19',
  first:'M5 5v14M19 5 8 12l11 7z', last:'M19 5v14M5 5l11 7-11 7z',
  back:'M15 5l-7 7 7 7', next:'M9 5l7 7-7 7',arrow:'M10 5 3 12l7 7M3 12h18',
  play:'M6 3v18l14-9z',pause:'M6 4h4v16H6zM14 4h4v16h-4z',
  expand:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  people:'M2 20v-2q0-5 7-5t7 5v2M5 7a4 4 0 1 1 8 0 4 4 0 1 1-8 0m12-3q5 3 0 6m0 3q5 1 5 7',
  search:'M17 10A7 7 0 1 1 3 10a7 7 0 1 1 14 0ZM15 15l6 6',
  clue:'M6 12V7a6 6 0 0 1 12 0v9a4 4 0 0 1-8 0V7a2 2 0 1 1 4 0v8',
  pin:'M12 21S4 14 4 9a8 8 0 0 1 16 0c0 5-8 12-8 12ZM9 9a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  check:'M4 12l5 5L20 6',
  lamp:'M8 21L10 9h4l2 12M6 21h12M8 9h8V5l-4-3-4 3ZM1 5l4 1m14 0 4-1M1 9l4-1m14 0 4 1',
  train:'M5 17V6q0-4 7-4t7 4v11H5Zm0-6h14m-14-5h14M8 17l-4 5m12-5 4 5M8 20h8M8 14h1m6 0h1',
  tower:'M7 22 12 7l5 15M6 13 17 20M18 13 7 20M5 2q-5 5 0 10M19 2q5 5 0 10M8 4q-3 3 0 6M16 4q3 3 0 6M11 7a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
}
export function icon(name) {
  const fill = ['play','pause'].includes(name) ? 'currentColor':'none'
  return `<svg class="glyph" viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`
}
for (const node of document.querySelectorAll('[data-icon]')) {
  node.insertAdjacentHTML('afterbegin', icon(node.dataset.icon))
  if (node.title) node.setAttribute('aria-label',node.title)
}

const editions = {
  fog: ['01','lamp'],
  rail:['02','train'],
  snow:['03','tower'],
}
export function jacket(key, book) {
  const [number,mark]=editions[key]
  return `<div class="edition">${icon(mark)} 案卷 ${number}<i></i>${esc(book.genre)}<em></em>6 人</div>
    <h2>${esc(book.title)}</h2>
    <p>${esc(book.intro)}</p>`
}

export function scene(key) {
  const holder=document.getElementById('landscape')
  if (holder.dataset.scene===key) return
  holder.dataset.scene=key
  const plate=document.createElement('div')
  plate.className='plate '+key
  const particles=Array.from({length:key==='snow'?52:13},(_,i)=>
    `<i style="--x:${i*37%101}%;--y:${i*73%100}%;--r:${i%3+1}px;--delay:-${i*.73}s;--t:${6+i%7}s"></i>`).join('')
  plate.innerHTML=`<img src="/games/mystery/${key}.webp" alt=""><div class="beam"></div><div class="weather">${particles}</div>`
  const old=holder.lastElementChild
  holder.append(plate)
  if (old) {
    const enter=()=>{
      if (!plate.isConnected) return
      plate.classList.add('arrive')
      setTimeout(()=>old.remove(),600)
    }
    plate.classList.add('loading')
    plate.querySelector('img').decode().then(enter,enter)
  }
}
