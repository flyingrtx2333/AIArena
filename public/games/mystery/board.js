import { escHtml as esc } from '/shared/providers-modal.js'
import { logo } from '/shared/room-players.js'
import { icon, jacket } from './prints.js'
import { likeness } from './profiles.js'

const $ = id => document.getElementById(id)
const table = $('suspects')
export const colors = { A:'#9ccfff', B:'#ff9689', C:'#cdb0ff', D:'#79e0b9', E:'#f4c16c', F:'#a6acf9' }
const seats = Object.keys(colors)
let active, pane = 'log', lastMove, lastFeed, filters = {}
const portrait = s => likeness(active.state.script,active.state.players[s].name)

export function sheet(title, html) {
  $('sheet-title').textContent = title
  $('sheet-body').innerHTML = html
  $('sheet').showModal()
  $('sheet-body').scrollTop = 0
}
$('close').onclick = () => $('sheet').close()
$('sheet').onclick = e => { if (e.target === $('sheet')) $('sheet').close() }

const exhibit = (site, text) => `<div class="exhibit"><b>${esc(site)}</b>${esc(text)}</div>`
const facts = cards => Object.entries(cards).map(([k,v]) => exhibit(k,v)).join('')
function profile(s) {
  const {state:st, people, me} = active
  const p = st?.players[s], person = people[s]
  const privateRole = st?.roles?.[s] || (s === me ? st?.mine : null)
  const story = privateRole ? `
    <h3>${privateRole.role}</h3>
    <p>${esc(privateRole.crime || active.book.guide.goal+'。'+active.book.guide.side)}${privateRole.answer ? ' 还原答案为 ' + esc(privateRole.answer) + '。' : ''}</p>
    <h3>秘密</h3><p>${esc(privateRole.secret)}</p>
    <h3>记忆</h3><p>${esc(privateRole.memory)}</p>
    <h3>你掌握的隐情</h3><p>${esc(privateRole.lead)}</p>
    ${facts(privateRole.hand)}` : ''
  const lines = (st?.log || []).filter(row => row.seat === s).reverse().map(row => `<p>${esc(row.text)}</p>`).join('')
  sheet(p ? p.name + ' · ' + p.job : person.name, `
    <div class="profile">${portrait(s)}<div><b>${esc(person.name)}</b> ${esc(person.detail || '')}
      <div>${p ? esc(p.group + ' · ' + p.mark) : esc(person.position || '')}</div></div></div>
    ${story}${lines ? '<h3>公开发言</h3>'+lines : ''}`)
}
$('dossier').onclick = () => profile(active.me)
table.onclick = e => {
  const s = e.target.closest('[data-seat]')?.dataset.seat
  if (!s) return
  const option = $('moves').querySelector(`input[data-target="${s}"]`)
  if (option) option.click()
  else profile(s)
}
// Only compare attributes the player picked. A forged exhibit can point to an innocent person.
function compare(st) {
  const roster = Object.values(st.players)
  const options = key => [...new Set(roster.map(p=>p[key]))].map(v=>
    `<button data-trait="${key}" aria-pressed="${filters[key]===v}">${esc(v)}</button>`).join('')
  const matches = roster.filter(p=>Object.entries(filters).every(([key,v])=>p[key]===v))
  return `<section id="compare">
    <h3>核对人物</h3>
    <div>${options('group')}${options('mark')}</div>
    <output>${Object.keys(filters).length ? matches.map(p=>esc(p.name)+' · '+esc(p.job)).join('　') : '点选证物里的特征，核对符合的人'}</output>
  </section>`
}
function publicEvidence(st) {
  return Object.entries(st.evidence).map(([label, text])=>{
    const sources = st.log.filter(r=>r.exhibit===text).map(r=>st.players[r.seat].name)
    return exhibit(label+(sources.length ? ' · '+sources.join('、') : ''), text)
  }).join('')
}
$('feed-list').onclick = e => {
  const option = e.target.closest('[data-trait]')
  if (option) {
    const key = option.dataset.trait, value = option.textContent
    if (filters[key] === value) delete filters[key]
    else filters[key] = value
    const index = [...$('compare').querySelectorAll('button')].indexOf(option)
    $('compare').outerHTML = compare(active.state)
    $('compare').querySelectorAll('button')[index].focus({preventScroll:true})
    return
  }
  const s = e.target.closest('[data-profile]')?.dataset.profile
  if (s) profile(s)
}
document.querySelector('.tabs').onclick = e => {
  const key = e.target.closest('[data-pane]')?.dataset.pane
  if (key) {
    pane = key
    $('journal').classList.add('open')
    feed(true)
  }
}

$('fold').onclick = () => $('journal').classList.remove('open')
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && !document.querySelector('dialog[open],.ar-modal:not([hidden])')) $('fold').click()
})

function finalReport(st) {
  const f = st.solution
  const person = s => st.players[s]?.name || '平票'
  return `<section id="solution">
    <h2>${esc(f.team)}胜利</h2>
    <b>${esc(st.result)}</b>
    <p>指认 · ${esc(person(f.picked))}　真凶 · ${esc(person(f.culprit))}</p>
    <p>${esc(f.crime)}</p><h3>${esc(f.question)}</h3>
    <p>全桌选择 · ${esc(f.chosen || '平票')}　答案 · ${esc(f.answer)}</p>
    <p>${esc(f.proof)}</p></section>`
}
function feed(force = false) {
  const {state:st, people, me} = active
  const key = [active.id, st.turn, pane].join('|')
  if (!force && lastFeed === key) return
  lastFeed = key
  for (const b of document.querySelectorAll('[data-pane]')) {
    b.classList.toggle('chosen', b.dataset.pane === pane)
    b.setAttribute('aria-pressed', String(b.dataset.pane === pane))
  }
  const who = s => esc(st.players[s].name)
  let html
  if (pane === 'cast' || (pane==='log' && st.turn===0 && !st.mine)) {
    html = seats.map(s => {
      const p = st.players[s]
      return `<button class="entry cast" data-profile="${s}">${portrait(s)}<div>
        <div class="who"><b>${who(s)} · ${esc(p.job)}${s===me?' · 我':''}</b><small>${esc(st.roles?.[s].role || people[s].name)}</small></div>
        <p>${esc(p.group)} · ${esc(p.mark)}</p></div></button>`
    }).join('')
  } else if (pane === 'proof') {
    html = compare(st) + (st.mine ? '<h3>我的证物</h3>'+(facts(st.mine.hand) || '尚未搜证') : '') +
      '<h3>公开证物</h3>' + (publicEvidence(st) || '尚未出示证物') +
      '<h3>案情</h3>' + st.log.filter(r=>r.type==='story').reverse().map(r=>`<p>${esc(r.text)}</p>`).join('')
  } else if (pane === 'vote') {
    html = st.ballots.map((votes,i) => `<h3>${i?'复投':'指认'}</h3>` + seats.map(s =>
      `<div class="count"><b>${who(s)}</b> → <b>${who(votes[s])}</b>${st.solution ? '<span>'+esc(st.solution.responses[s])+'</span>' : ''}</div>`).join('')).join('') ||
      '<p class="event">全员投票后公开票型</p>'
  } else {
    const opening = st.turn === 0
    html = (st.solution ? finalReport(st) : '') + (opening ? [] : st.log).map(r => {
      if (r.type === 'result') return ''
      if (!r.seat) return `<p class="story">${esc(r.text)}</p>`
      return `<div class="entry"><button data-profile="${r.seat}" aria-label="${who(r.seat)}">${portrait(r.seat)}</button>
        <div><div class="who"><b>${who(r.seat)}${r.suspect ? ' → '+who(r.suspect):r.reply_to ? ' 回应 '+who(r.reply_to):''}</b>
        <small>${esc(people[r.seat].name)}</small></div><p>${esc(r.text)}</p>${r.exhibit ? exhibit(r.site,r.exhibit):''}</div></div>`
    }).join('')
    if (opening && st.mine) html = `<div class="profile">${portrait(me)}
      <div><b>${who(me)} · ${esc(st.players[me].job)}</b><p>${esc(st.players[me].group)} · ${esc(st.players[me].mark)}</p></div></div>
      <h3>${st.mine.crime?'你的行动':'现场记忆'}</h3>
      <p>${esc(st.mine.crime || st.mine.memory)}</p>
      <h3>你的秘密</h3><p>${esc(st.mine.secret)}</p>
      <h3>你掌握的隐情</h3><p>${esc(st.mine.lead)}</p>`
  }
  const box = $('feed-list')
  const top = force || pane === 'log' ? 0 : box.scrollTop
  box.innerHTML = html
  box.scrollTop = top
}

function control(st, menu) {
  const list = Object.entries(menu.choices)
  const challenge = st.phase === 'challenge'
  const locating = ['search','inspect'].includes(st.phase)
  const target = ['vote','runoff','challenge'].includes(st.phase)
  const button = (value, label, target = false, name = 'choice', checked = false) =>
    `<label><input type="radio" name="${name}" value="${esc(value)}" ${target ? 'data-target="'+value+'"' : ''} ${checked?'checked':''} required><span>${locating ? esc(value)+'<small>'+esc(label)+'</small>' : esc(label)}</span></label>`
  const choices = challenge ? list.filter(([k])=>k.startsWith('show:')).map(([k])=>
    button(k.slice(5),st.players[k.slice(5)].name,true)).join('') :
    list.map(([k,v]) => button(k,v,['vote','runoff'].includes(st.phase),'choice',list.length===1)).join('')
  const card = ['speak','challenge'].includes(st.phase) && Object.entries(st.mine.hand).at(-1)
  return `<form id="decision"><div class="question">${icon(locating ? 'search' : 'note')}${esc(menu.title)}${target?'<span id="chosen-target"></span>':''}</div>
    ${card ? exhibit(...card) : ''}
    <div class="choices${locating?' locations':''}" ${target || st.phase==='reply'?'hidden':''}>${choices}</div>
    ${challenge ? '<div class="choices">'+button('show','公开证物',false,'visibility',true)+button('keep','保留证物',false,'visibility')+
      (st.mine.copy ? button('forge','出示仿件',false,'visibility') : '')+'</div>':''}
    ${menu.limit ? `<textarea id="words" rows="1" name="words" aria-label="发言，可编辑" required placeholder="写下你想说的话" maxlength="${menu.limit}"></textarea>` : ''}
    <button class="gold" id="commit" disabled>${menu.limit ? st.phase==='reply' ? '回应' : '发言' : ['vote','runoff'].includes(st.phase) ? '确认指认' : st.phase==='answer' ? '密封答案' : '搜证'}</button></form>`
}
function moves(reset) {
  const {state:st, menu, me, submit, paused, again, wait} = active
  const panel = $('moves')
  panel.hidden = !me
  if (!me) {
    panel.replaceChildren()
    return
  }
  const key = JSON.stringify([st.turn,menu,paused,wait,again?.label])
  if (!reset && lastMove === key) return
  lastMove = key
  for(const node of table.children) {
    node.removeAttribute('aria-pressed')
    node.classList.remove('selected')
  }
  if (!menu) {
    panel.innerHTML = again ? `<button class="gold" id="again">${esc(again.label)}</button>` :
      `<div class="waiting">${esc(paused || wait || (st.speaker ? st.players[st.speaker].name+' 正在发言' : '等待其他玩家行动'))}</div>`
    if (again) {
      $('again').onclick = again.run
      $('again').disabled = !!again.disabled
    }
    return
  }
  panel.innerHTML = control(st,menu)
  const form = $('decision')
  let draft = ''
  if (menu.limit) {
    form.elements.words.onkeydown = e => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault()
        if (!$('commit').disabled) form.requestSubmit()
      }
    }
    form.elements.words.oninput = e => {
      if (/[\r\n]/.test(e.target.value)) e.target.value = e.target.value.replace(/[\r\n]+/g, ' ')
    }
  }
  form.onchange = () => {
    $('commit').disabled = !form.elements.choice.value
    if (menu.drafts) {
      const fields = form.elements
      const key = (fields.visibility ? fields.visibility.value+':' : '') + fields.choice.value
      const suggestion = menu.drafts[key] || ''
      if (!fields.words.value || fields.words.value === draft) fields.words.value = suggestion
      draft = suggestion
    }
    if (st.phase==='challenge' && st.mine.copy) {
      const fake = form.elements.visibility.value==='forge'
      const [site,text] = Object.entries(st.mine.hand).at(-1)
      form.querySelector('.exhibit').innerHTML = '<b>'+esc(fake ? '仿件' : site)+'</b>'+esc(fake ? st.mine.copy : text)
    }
    if ($('chosen-target')) {
      const seat = form.elements.choice.value
      $('chosen-target').textContent = seat ? st.players[seat].name : '点击人物选择'
      for (const node of table.children) {
        if (!form.querySelector('input[data-target="'+node.dataset.seat+'"]')) continue
        node.setAttribute('aria-pressed',String(node.dataset.seat===seat))
        node.classList.toggle('selected',node.dataset.seat===seat)
      }
      if (seat) link(me,seat)
    }
  }
  form.onchange()
  form.onsubmit = async e => {
    e.preventDefault()
    if (form.inert || !form.reportValidity()) return
    if (form.elements.words && !form.elements.words.value.trim()) return form.elements.words.focus()
    const fields = form.elements
    const choice = (fields.visibility ? fields.visibility.value + ':' : '') + fields.choice.value
    form.inert = true
    try { await submit(choice, fields.words?.value || '') } finally { form.inert = false }
  }
}

const phases = [
  ['search','初搜'], ['speak','陈述'], ['inspect','复搜'], ['challenge','对质'],
  ['defend','申辩'], ['answer','还原'], ['vote','指认'], ['done','揭晓'],
]

// The red thread connects a public challenge or the player's tentative selection.
function link(from,to) {
  const wire = $('thread')
  if(!from || !to) return wire.replaceChildren()
  const x = 50+100*seats.indexOf(from), y = 50+100*seats.indexOf(to)
  wire.innerHTML = `<path d="M${x} 23 Q${(x+y)/2} -13 ${y} 23" pathLength="1"/>
    <circle cx="${x}" cy="23" r="3"/><circle cx="${y}" cy="23" r="3"/>`
}

function stage(st, me) {
  const phase = ({runoff:'vote',reply:'challenge'})[st.phase] || st.phase
  const step = phases.findIndex(([name])=>name===phase)
  $('steps').innerHTML = phases.map(([,name],i)=>
    `<li class="${i<step?'passed':''}" ${i===step?'aria-current="step"':''}>${name}</li>`).join('')
  $('core-phase').textContent = st.label
  const item = st.log[0]
  const guide = active.book.guide
  const name = s=>esc(st.players[s].name)
  let title, words
  if (st.solution) {
    const f=st.solution
    title=f.team+'胜利'
    words=`真凶是${name(f.culprit)}。${esc(st.result)}`
  } else if (me && st.phase === 'search') {
    title = st.mine.crime ? '你是真凶，别被票出' : esc(guide.goal)
    words = st.mine.crime ? '先查一处，看看谁会被怀疑。你可以藏起不利证物，复搜后还有一次出示仿件的机会。' : esc(guide.first)
  } else if (me && st.phase === 'inspect') {
    title = '核对'+esc(guide.match)
    words = esc(guide.second)
  } else if (me && st.phase === 'answer') {
    title = st.script === 'snow' ? '投票选撤离路线' : '还原案情'
    words = esc(guide.side)
  } else if (me && ['vote','runoff'].includes(st.phase)) {
    title = st.phase==='runoff' ? '平票，再选一次' : '谁是凶手？'
    words = st.phase==='runoff' ? esc(item.text) : st.mine.crime ? '选一个人，把票引开。' :
      '对照「证物」里的'+esc(guide.match)+'，点头像投票。小心，有人可能出示过仿件。'
  } else if (item.seat) {
    title = name(item.seat)+(item.suspect ? '　→　'+name(item.suspect) : item.reply_to ? ' 回应 '+name(item.reply_to) : '的证词')
    words = '“'+esc(item.text)+'”'
  } else {
    title = ({search:'案发现场',inspect:'新的发现',defend:'最后申辩',answer:'还原案情',vote:'指认真凶',
      runoff:'重新投票'})[st.phase] || (st.speaker ? name(st.speaker)+'先发言' : st.label)
    words = esc(item.text)
  }
  $('moment').innerHTML=`<div class="reveal">
    <h3>${title}</h3>
    <p>${words}</p>
    ${item.exhibit && !me ? exhibit(item.site,item.exhibit) : ''}
    ${st.solution ? '<span class="seal">结案</span>' : ''}
    </div>`
  $('moment').scrollTop=0
  link(item.seat,item.suspect || item.reply_to)
  const votes=Object.values(st.ballots.at(-1)||{})
  for (const [i,s] of seats.entries()) {
    const p=st.players[s], person=active.people[s], button=table.children[i]
    const won=st.winner.split(',').includes(s), speaking=item.seat===s, target=item.suspect===s
    const count=votes.filter(x=>x===s).length
    const status=st.roles ? st.roles[s].role+' · '+count+'票' :
      speaking ? '发言' : target ? '被质询' : st.speaker===s ? '待发言' : count ? count+' 票' : ''
    button.className=[s===me && 'mine',speaking && 'speaking',target && 'accused',won && 'winner',
      st.solution?.culprit===s && 'guilty'].filter(Boolean).join(' ')
    button.title=[p.name,p.job,p.group,p.mark,person.name,person.detail].filter(Boolean).join(' · ')
    button.setAttribute('aria-label',button.title+(status?' · '+status:''))
    button.querySelector('.stamp').textContent=status
    button.querySelector('.credit').innerHTML=active.localCast || s===me && person.name==='我' ? esc(p.job) : logo(person)+esc(person.name)
  }
}

export function paint(next) {
  const {state:st,book,me,id}=next
  const reset = id!==active?.id || !active?.state || !st || (st.result && !active.state.result)
  if (id!==active?.id) $('sheet').close()
  const changed=reset || st.turn!==active.state.turn
  if (!reset && changed && next.menu && st.mine && !$('journal').classList.contains('open')) {
    if (['inspect','answer','vote'].includes(st.phase)) pane = 'proof'
    if (['reply','challenge'].includes(st.phase)) pane = 'log'
  }
  if (reset) {
    filters = {}
    pane = 'log'
    $('journal').classList.toggle('open',!!st?.result)
  }
  active=next
  $('investigation').hidden = $('journal').hidden = !st
  $('room-poster').hidden = !next.room || !!st
  if (!st) {
    if (next.room) $('room-poster').innerHTML=jacket(next.script,book)
    return
  }
  $('investigation').dataset.phase=st.phase
  $('case-title').textContent=book.title
  $('dossier').hidden = !st.mine
  if(st.mine) $('dossier').innerHTML=icon('book')+'我的剧本 <b>'+esc(st.mine.role)+'</b>'
  if (reset) {
    table.innerHTML=seats.map((s,i)=>{
      const p=st.players[s]
      return `<button type="button" data-seat="${s}" style="--n:${i}">
        <span class="photo">${portrait(s)}<span class="stamp"></span></span>
        <b>${s===me?'<em>我</em>':''}${esc(p.name)}</b>
        <span class="traits"><span>${esc(p.group)}</span><span>${esc(p.mark)}</span></span>
        <span class="credit"></span>
      </button>`
    }).join('')
  }
  if(changed) {
    stage(st,me)
    $('proof-count').textContent = Object.keys(st.evidence).length || ''
    if (!reset && st.result) $('journal').classList.add('open')
  }
  feed(reset || (changed && pane==='proof' && !!next.menu))
  moves(reset)
}
