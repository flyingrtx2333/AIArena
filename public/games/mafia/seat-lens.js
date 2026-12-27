import { escHtml as esc } from '/shared/providers-modal.js'
import { icon } from './icons.js'
import { relationMarkup } from './relations.js'
import { perspective } from './perspective.js'

const colors = {wolf:'#ff9589',seer:'#93cfff',witch:'#c3a6fa',hunter:'#ffba86',fool:'#eeb2ce',villager:'#83e1c1'}
const seatOf = node => node?.closest('.seat-node,[data-lens-seat]')
const idOf = node => node.dataset.lensSeat || node.dataset.seat
const reduced = matchMedia('(prefers-reduced-motion: reduce)')

function journal(p) {
  const facts = p.facts.map(([label,value]) =>
    `<div><dt>${label}</dt><dd>${value.split('、').map(item=>'<span>'+esc(item)+'</span>').join('、')}</dd></div>`).join('')
  const notes = p.notes.map(({day,night,label,body,tone,link},i) =>
    `<li class="lens-${tone}" ${link ? 'data-note="'+i+'"' : ''}><time>${icon(night?'moon':'sun')} 第 ${day} ${night?'夜':'天'}</time>
      ${link ? '<button type="button" aria-label="在圆桌查看'+esc(label)+'">'+icon('eye')+'</button>' : ''}
      <strong>${esc(label)}</strong>${body ? '<p>'+esc(body)+'</p>' : ''}</li>`).join('')
  return `<div class="lens-hero">
    <div class="lens-identity"><strong>${esc(p.name)}</strong>${p.roleName ? '<b>'+esc(p.roleName)+'</b>' : ''}
      <span>${esc(p.status)}</span></div>
    ${p.strength ? '<p>'+p.strength+'</p>' : ''}
    </div>
    ${facts ? '<h3>'+icon('eye')+'已知信息</h3><dl>'+facts+'</dl>' : ''}
    <h3>${icon('history')}关键节点</h3>
    ${notes ? '<ol>'+notes+'</ol>' : '<p class="lens-empty">还没有相关记录</p>'}`
}

function trail(positions,seat,target) {
  if (!target) return ''
  return `<svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
    ${relationMarkup(positions,[[seat,target]])}</svg>`
}

export function createSeatLens(stage,aside,focus) {
  const panel = document.createElement('section')
  panel.className = 'seat-journal'
  panel.setAttribute('aria-label','选手视角')
  panel.hidden = true
  panel.innerHTML = `<div class="lens-bar">${icon('eye')}<b></b>
    ${focus ? '<button type="button" class="lens-shot">'+icon('camera')+'特写</button>' : ''}
    <button type="button" class="lens-close" aria-label="退出选手视角">×</button></div><div class="lens-scroll" tabindex="0"></div>`
  aside.append(panel)
  const body = panel.querySelector('.lens-scroll')
  const layer = document.createElement('div')
  layer.className = 'lens-scene'
  layer.setAttribute('aria-hidden','true')
  let view, current, openTimer, closeTimer, touch, pinned, lastBody, lastScene, selected
  const nodes = () => stage.querySelectorAll('.seat-node,[data-lens-seat]')
  let previous
  function animateTable({id,state,rows}) {
    const last = rows.at(-1)
    const event = [id,state.turn,rows.length,state.phase,last?.seat,last?.type].join('/')
    if (previous?.event === event) return
    const old = previous
    previous = {event,id,phase:state.phase,turn:state.turn,players:state.players}
    if (reduced.matches || current) return
    const first = old?.id !== id
    if (!first && (old.turn > state.turn || state.turn > old.turn+1)) return
    if (first || old.phase !== state.phase) {
      stage.querySelector('.table-core,.center')?.animate([
        {opacity:.2,translate:'0 8px'}, {opacity:1,translate:'0 0'},
      ],{duration:420,easing:'ease-out'})
    }
    nodes().forEach((node,i)=>{
      const s = idOf(node)
      const art = node.querySelector('canvas,.profile-photo,.model-logo')
      if (first) {
        node.animate([{opacity:0,translate:'0 12px'},{opacity:1,translate:'0 0'}],
          {duration:360,delay:i*36,fill:'backwards',easing:'ease-out'})
      } else if (old.players[s]?.alive && !state.players[s].alive) {
        art?.animate([{opacity:1,translate:'0 0'},{opacity:.32,translate:'0 5%'},{translate:'0 0'}],{duration:700})
      } else if (!last?.autonomous && last?.type === 'speech' && last.target === s) {
        art?.animate([{translate:'0 0'}, {translate:'-3% 1%'},{translate:'1% 0'},{translate:'0 0'}],{duration:420})
      }
    })
  }
  function close() {
    clearTimeout(openTimer)
    clearTimeout(closeTimer)
    if (!current) return
    current = lastBody = lastScene = selected = null
    pinned = false
    panel.hidden = true
    body.replaceChildren()
    layer.remove()
    delete stage.dataset.inspect
    stage.style.removeProperty('--lens')
    for (const node of nodes()) delete node.dataset.lens
  }
  function show(seat,lock=false,refresh=false) {
    if (!refresh) {
      clearTimeout(openTimer)
      clearTimeout(closeTimer)
    }
    if (!view?.state.players[seat] || !stage.querySelector('.seat-node,[data-lens-seat]')) return
    const changed = current !== seat
    current = seat
    pinned = lock
    const p = perspective(view,seat)
    const tone = colors[p.role] || '#f3ce93'
    stage.dataset.inspect = seat
    stage.style.setProperty('--lens',tone)
    panel.style.setProperty('--lens',tone)
    const mode = p.personal ? view.me ? '我的视角' : '选手视角' : '公开视角'
    panel.querySelector('.lens-bar b').textContent = mode
    const html = journal(p)
    if (html !== lastBody) {
      const top = body.scrollTop
      body.innerHTML = html
      lastBody = html
      body.scrollTop = changed ? 0 : top
      if (!reduced.matches && !top && !changed) {
        body.querySelector('li')?.animate([{translate:'0 -5px',opacity:.3},{translate:'0 0',opacity:1}],{duration:240})
      }
    }
    selected = p
    const highlighted = body.querySelector('[data-note][aria-current=true]')
    pointTo(p.notes[highlighted?.dataset.note]?.link || p.link)
    if (changed) body.scrollTop = 0
  }
  function pointTo(link) {
    const p = selected, seat = p.seat
    const table = stage.querySelector('#council-table,.table')
    if (!table) return
    const positions = view.positions
    for (const node of nodes()) {
      const s = idOf(node)
      node.dataset.lens = s === seat ? 'self' : s === link?.target ? 'target' : p.allies.includes(s) ? 'ally' : 'other'
    }
    for (const li of body.querySelectorAll('[data-note]')) {
      li.setAttribute('aria-current',String(p.notes[li.dataset.note]?.link === link))
    }
    const mode = p.personal ? '选手视角' : '公开视角'
    const scene = trail(positions,seat,link?.target) +
      `<div class="lens-caption">${icon(link ? link.night?'moon':'sun' : 'eye')}
      <small>${link ? '第 '+link.day+(link.night?' 夜':' 天')+' · ' : ''}${esc(p.name)}</small>
      <strong>${link ? link.edge+' '+esc(view.names[link.target]) : p.roleName || mode}</strong></div>`
    if (scene !== lastScene) { layer.innerHTML = scene; lastScene = scene }
    if (layer.parentNode !== table) table.append(layer)
    panel.hidden = false
  }
  function review(e) {
    const li = e.target.closest('[data-note]')
    if (!li || li.getAttribute('aria-current') === 'true') return
    pointTo(selected.notes[li.dataset.note].link)
  }
  body.addEventListener('pointerover',review)
  body.addEventListener('click',review)
  body.addEventListener('focusin',review)
  function preview(e) {
    const node = seatOf(e.target)
    if (!node || !view || node.hasAttribute('data-replace') || e.pointerType === 'touch' || pinned || (e.type === 'focusin' && !node.matches(':focus-visible'))) return
    if (node.contains(e.relatedTarget)) return
    clearTimeout(closeTimer)
    clearTimeout(openTimer)
    openTimer = setTimeout(()=>{ if (node.isConnected) show(idOf(node)) },current ? 90 : 230)
  }
  function leave(e) {
    if (pinned || seatOf(e.target)?.contains(e.relatedTarget)) return
    clearTimeout(openTimer)
    if (panel.contains(e.relatedTarget)) return
    clearTimeout(closeTimer)
    closeTimer = setTimeout(close,350)
  }
  stage.addEventListener('pointerover',preview)
  stage.addEventListener('pointerout',leave)
  stage.addEventListener('focusin',preview)
  stage.addEventListener('focusout',leave)
  stage.addEventListener('pointerdown',e=>{ touch = e.pointerType === 'touch' })
  stage.addEventListener('click',e=>{
    const node = seatOf(e.target)
    if (!node || !view) return
    if (node.hasAttribute('data-replace')) { close(); return }
    if (focus && !view.me && !touch) { close(); return }
    e.stopPropagation()
    const seat = idOf(node)
    if (pinned && seat === current) close()
    else show(seat,true)
  },true)
  stage.addEventListener('wheel',e=>{
    if (!current || !seatOf(e.target) || e.ctrlKey || e.metaKey) return
    body.scrollTop += e.deltaY
    e.preventDefault()
  },{passive:false})
  panel.addEventListener('pointerenter',()=>clearTimeout(closeTimer))
  panel.addEventListener('pointerleave',leave)
  panel.querySelector('.lens-close').onclick = close
  if (focus) panel.querySelector('.lens-shot').onclick = () => { const seat = current; close(); focus(seat) }
  document.addEventListener('pointerdown',e=>{
    if (!panel.contains(e.target) && !seatOf(e.target)) close()
  },true)
  document.addEventListener('keydown',e=>{
    if (e.key === 'Escape' && current) { close(); e.preventDefault() }
  },true)
  window.addEventListener('blur', close)
  return {
    get active() { return !!current },
    update(next) {
      if (!next || view?.id !== next.id || view?.privateFor !== next.privateFor || next.state.turn < view?.state.turn) close()
      view = next
      if (focus) panel.querySelector('.lens-shot').hidden = !!next?.blockFocus
      if (next) animateTable(next)
      if (current) show(current,pinned,true)
    },
  }
}
