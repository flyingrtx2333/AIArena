import { castModels, portraitSlots } from './cast.js'
import { modelLogoSvg } from '/shared/providers-modal.js'
import { portraitFor, reduced } from '/shared/portraits.js'
import { chooseShot, decisionsFor } from './highlights.js'
import { icon } from './icons.js'

const el = id => document.getElementById(id)
const storage = 'arena.mafia.director'
function showPhoto(image, url) {
  image.hidden = !url
  if (!url) image.removeAttribute('src')
  else if (image.getAttribute('src') !== url) image.src = url
}

const accents = {
  seer:'#8acbff', wolf:'#ff8c85', heal:'#7ce7c5', poison:'#d2a1ff', hold:'#d2a1ff', hunter:'#ffb271',
  exile:'#ff957d', fool:'#f7a4cd', election:'#ffe09d', speech:'#f6d597',
}

export function createDirector({getView,render,readSeat}) {
  const panel = el('focus-shot'), toggle = el('btn-director')
  const canvas = panel.querySelector('canvas'), logo = panel.querySelector('.focus-logo')
  const reverse = panel.querySelector('.focus-counter'), reaction = reverse.querySelector('canvas')
  const primaryPhoto = panel.querySelector('.focus-orbit img'), reversePhoto = reverse.querySelector('img')
  const guess = el('focus-guess')
  let automatic = localStorage.getItem(storage) !== '0'
  let pinned = '', current = '', key = '', skip = '', match, turn, ended
  let cursor = null, last = 0, moment = ''
  const dust = panel.querySelector('.focus-embers')
  for (let i=1;i<=36;i++) {
    const ember = document.createElement('i')
    ember.style.cssText = 'left:'+ (i*37%100) +'%;top:'+ (i*59%100) +'%;animation-delay:-'+ (i%11) +'s;--r:'+(i%4+1)+'px'
    dust.append(ember)
  }
  function select(seat) {
    pinned = seat
    cursor = null
    skip = ''
    render()
  }
  function move(delta) {
    const {seats} = getView().state
    select(seats[(seats.indexOf(current)+delta+seats.length)%seats.length])
  }
  function close() {
    skip = moment
    pinned = ''
    render()
    const node = document.querySelector('.seat-node[data-seat="'+current+'"]')
    node?.focus({preventScroll:true})
  }
  function mode() {
    toggle.setAttribute('aria-pressed',String(automatic))
    toggle.title = automatic ? '关闭自动导播 (C)' : '开启自动导播 (C)'
    toggle.querySelector('span').textContent = automatic ? '自动导播' : '全景'
  }
  mode()
  toggle.onclick = () => {
    automatic = !automatic
    localStorage.setItem(storage,automatic ? '1':'0')
    skip = pinned = ''
    mode()
    render()
  }
  el('focus-exit').onclick = close
  el('focus-prev').onclick = () => move(-1)
  el('focus-next').onclick = () => move(1)
  el('focus-earlier').onclick = () => { cursor = Math.max(0,(cursor ?? last)-1); render() }
  el('focus-later').onclick = () => { cursor = cursor + 1 >= last ? null : cursor + 1; render() }
  el('focus-records').onclick = () => { pinned = current; readSeat(current); render() }
  document.addEventListener('keydown',e => {
    if (e.defaultPrevented || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.target.matches('input,textarea,select,[contenteditable]')) return
    if (document.querySelector('dialog[open],.ar-modal:not([hidden])')) return
    if (e.key === 'Escape' && !panel.hidden) { e.preventDefault(); close() }
    if (!getView()?.lobby && e.key.toLowerCase() === 'c') { e.preventDefault(); toggle.click() }
  })

  function update(v,rows,guesses,secrets,inspecting) {
    const {state,action,speech} = v
    if (match !== v.match.id || turn > v.turn || Math.abs(v.turn-turn)>1 || (!ended && state.result)
        || v.lobby || v.paused || v.prompt) {
      pinned = skip = key = ''
      cursor = null
    }
    match = v.match.id
    turn = v.turn
    ended = state.result
    moment = [match,turn,action?.kind,action?.entry,speech?.seat].join('/')
    if (skip && moment !== skip) skip = ''
    const auto = automatic && !inspecting && v.speed < 4 && !reduced.matches
    const history = pinned ? decisionsFor(rows,pinned) : []
    last = history.length - 1
    if (cursor != null && cursor >= last) cursor = null
    const shot = (pinned || auto) && chooseShot(v,rows,pinned,secrets,history[cursor])
    const stamp = shot ? [match,shot.seat,shot.kind,shot.title,shot.verdict,shot.quote,shot.topic,shot.counter,cursor].join('/') : ''
    if (!shot || moment === skip) {
      if (panel.hidden) return
      panel.hidden = true
      reverse.hidden = true
      showPhoto(primaryPhoto)
      showPhoto(reversePhoto)
      reverse.querySelector('strong').textContent = ''
      panel.removeAttribute('data-pair')
      panel.removeAttribute('data-seat')
      panel.removeAttribute('data-kind')
      el('focus-fact').removeAttribute('title')
      guess.removeAttribute('data-guess')
      canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height)
      for (const id of ['focus-role','focus-quote','focus-title','focus-name','focus-fact','focus-model','focus-topic','focus-when']) el(id).replaceChildren()
      key = ''
      return
    }
    const seat = shot.seat
    const fresh = key !== stamp || panel.hidden
    if (fresh) {
      canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height)
      key = stamp
      panel.style.removeProperty('--shot-opacity')
      panel.classList.remove('on-air')
    }
    current = seat
    const name = v.match.names[seat]
    const player = state.players[seat]
    const model = v.match.config.models[seat]
    const characters = castModels(v.match)
    const slots = portraitSlots(characters)
    const art = s => v.people?.[s].art || portraitFor(characters[s],v.match.names[s],slots[s] ?? state.seats.indexOf(s))
    const portrait = art(seat)
    const photo = v.people?.[seat].photo
    const known = v.reveal || (v.people && player.role) || player.revealed || (!state.dark && !player.alive) || shot.kind === 'fool' || shot.kind === 'hunter'
    const night = shot.night ?? (state.phase === 'night' && action?.kind !== 'hunter')
    const tone = shot.duel ? '#ffbb93' : accents[shot.kind] || '#efd1a0'
    const other = !pinned && shot.counter && shot.counter !== seat ? shot.counter : ''
    const otherPhoto = other && v.people?.[other].photo
    const pair = other && (otherPhoto || art(other))
    showPhoto(primaryPhoto,photo)
    showPhoto(reversePhoto,otherPhoto)
    reaction.hidden = !!otherPhoto
    reverse.hidden = !pair
    panel.toggleAttribute('data-pair',!!pair)
    reverse.querySelector('strong').textContent = pair ? v.match.names[other] : ''
    if (fresh) reaction.getContext('2d').clearRect(0,0,reaction.width,reaction.height)
    panel.style.setProperty('--light',tone)
    panel.dataset.kind = shot.kind
    panel.dataset.seat = seat
    panel.dataset.paused = String(!v.playing && !pinned)
    panel.dataset.manual = String(!!pinned)
    panel.hidden = false
    canvas.hidden = !!photo || !portrait
    logo.hidden = !!photo || !!portrait
    if (!logo.hidden) {
      logo.innerHTML = modelLogoSvg(characters[seat])
      if (!logo.children.length) logo.textContent = name.slice(0,1)
    }
    el('focus-when').innerHTML = icon(night ? 'moon':'sun') + '第 ' + (shot.day || state.day) + (night ? ' 夜' : ' 天')
    el('focus-topic').textContent = shot.topic
    el('focus-name').textContent = name
    el('focus-role').textContent = [state.sheriff === seat && '警长',known && player.role_name].filter(Boolean).join(' · ')
    el('focus-model').textContent = v.people?.[seat].human ? '真人玩家' : model === 'local' ? '本地模拟' : model.split('|').at(-1).replace(/^[\w.-]+:(?!\d)/,'')
    panel.querySelector('.focus-history').hidden = !pinned || last < 1
    el('focus-index').textContent = '决策 ' + ((cursor ?? last) + 1) + ' / ' + history.length
    el('focus-earlier').disabled = (cursor ?? last) <= 0
    el('focus-later').disabled = cursor == null
    if (fresh) {
      const title = el('focus-title')
      title.textContent = shot.title
      title.classList.toggle('long',shot.title.length>8)
      if (shot.verdict) {
        const tag = document.createElement('span')
        tag.textContent = shot.verdict
        tag.className = shot.verdict === '狼人' ? 'wolf' : 'villager'
        title.append(tag)
      }
    }
    const quote = el('focus-quote')
    quote.textContent = shot.quote || ''
    quote.hidden = !shot.quote
    quote.dataset.source = shot.source || ''
    quote.classList.toggle('long',shot.quote?.length > 36)
    const fact = el('focus-fact')
    fact.hidden = !shot.fact
    fact.replaceChildren()
    fact.removeAttribute('title')
    if (shot.fact) {
      const label = document.createElement('span')
      label.textContent = shot.fact[0]
      fact.replaceChildren(label,shot.fact[1])
      fact.title = shot.fact.join(' · ')
    }
    el('focus-records').hidden = !!v.people && !v.recorded
    guess.hidden = !!v.people || v.reveal || !!player.revealed || !el('thought-modal').hidden || (!player.alive && !guesses.has(seat))
    if (guess.hidden) guess.removeAttribute('data-guess')
    else {
      guess.dataset.guess = seat
      guess.textContent = guesses.has(seat) ? '取消标记' : '猜狼'
    }
    if (fresh) {
      void panel.offsetWidth
      panel.classList.add('on-air')
      if (pinned) el('focus-exit').focus({preventScroll:true})
    }
    // Slow only the local presentation clock. No delay goes to the match engine.
    const slow = !!action && action.hit && !action.individual && !action.proposal && !pinned && auto
    return {seat,canvas,slow,counter:pair ? other : '',reaction,freeze:!fresh && panel.dataset.paused === 'true'}
  }
  return {update,select}
}
