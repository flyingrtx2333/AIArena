import { createHangar } from './hangar.js'

// Columns, rows and plan views for the shipyard graph. Availability, costs,
// actual fittings and the live research queue come from the replay frame.
const ships = {
  护卫舰: [
    1,
    1,
    'M20 2 24 19 37 33 37 37 22 31 20 37 18 31 3 37 3 33 16 19Z',
    '高速前哨',
    '初始舰型。高速侦察、争夺空星系，适合填补航线缺口。',
  ],
  驱逐舰: [
    2,
    1,
    'M20 3 24 15 29 6 30 31 24 37 20 31 16 37 10 31 11 6 16 15Z',
    '护航截击',
    '攻击护卫舰或航母时威力 +1，适合掩护主力舰。',
  ],
  巡洋舰: [
    3,
    1,
    'M20 1 26 14 25 23 31 17 32 32 26 36 22 34 20 39 18 34 14 36 8 32 9 17 15 23 14 14Z',
    '综合作战',
    '从轻型舰过渡到主力舰。兼顾火力、射程与机动性。',
  ],
  天启: [
    1,
    2,
    'M20 1 22 21 28 19 32 4 34 25 28 34 22 32 20 39 18 32 12 34 6 25 8 4 12 19 18 21Z M13 12A7 7 0 1 0 27 12A7 7 0 1 0 13 12',
    '实验级 · 破盾',
    '天启脉冲炮对力场舰威力 +4，对其他目标 +1。优先压制远程护盾舰。',
  ],
  战列舰: [
    2,
    2,
    'M20 1 26 8 26 13 30 16 30 30 25 36 15 36 10 30 10 16 14 13 14 8Z M19 9H21V26H19Z',
    '主力炮击',
    '重装多炮塔平台。基础攻击 7，速度较慢，需要前卫掩护。',
  ],
  无畏舰: [
    3,
    2,
    'M15 3H25L31 9 35 20 32 33 25 37H15L8 33 5 20 9 9Z M12 12H15V28H12Z M25 12H28V28H25Z',
    '重装防线',
    '距离大于 6 时，每次受到的攻击威力 −2。适合吸收远射。',
  ],
  航母: [
    2,
    3,
    'M6 3H15V12H25V3H34V35H25V30H15V35H6Z M9 8V30H11V8Z M29 8V30H31V8Z',
    '舰载航空',
    '双甲板提供 5 级基础射程。畏惧驱逐舰突进。',
  ],
  泰坦: [
    1,
    4,
    'M18 1H22V14L25 16 29 5 34 23 32 32 26 34 25 38H15L14 34 8 32 6 23 11 5 15 16 18 14Z M18 19H22V31H18Z',
    '实验级 · 攻坚',
    '裂界重炮忽略 2 点减伤，攻击星防时威力再 +3。',
  ],
  蜂巢母舰: [
    3,
    4,
    'M20 2 24 10 31 6 37 15 33 21 37 28 29 36 21 33 20 38 19 33 11 36 3 28 7 21 3 15 9 6 16 10Z M10 14H15V19H10Z M25 14H30V19H25Z M10 24H15V29H10Z M25 24H30V29H25Z',
    '实验级 · 拦截',
    '蜂群机翼每 5 拍可出击一次。对速度至少 4 的目标威力 +2。',
  ],
  焚天神兵: [
    2,
    5,
    'M20 0 24 6 20 8 16 6Z M3 7 10 15 10 23 20 30 30 23 30 15 37 7 36 24 26 35 20 40 14 35 4 24Z M12 17A8 8 0 1 0 28 17A8 8 0 1 0 12 17 M16 17A4 4 0 1 1 24 17A4 4 0 1 1 16 17',
    '终极兵器',
    '焚天光矛在距离大于 6 时威力 +7，穿透全部装甲减伤。近距威力 −4，充能需要 12 拍。',
  ],
}
const links = [
  ['驱逐舰', 'M50 50H150'],
  ['巡洋舰', 'M150 50H250'],
  ['战列舰', 'M250 50V100H150V150'],
  ['无畏舰', 'M150 150H250'],
  ['天启', 'M150 150H50'],
  ['航母', 'M150 150V250'],
  ['泰坦', 'M150 250V300H50V350'],
  ['蜂巢母舰', 'M150 250V300H250V350'],
  ['泰坦', 'M50 350V400H150'],
  ['蜂巢母舰', 'M250 350V400H150'],
  ['焚天神兵', 'M150 400V450'],
  ['天启', 'M50 150H2V450H150'],
]
const branches = {
  舰工: '解锁更大的舰体和船坞。第六级在重型旗舰与量产舰队之间择一。',
  火控: '每两级使新舰攻击 +1。第三级起，新舰射程 +1。',
  防护: '每两级使新舰防御 +1，同时提升耐久与抗打击能力。',
  电子: '每两级使新舰探测、干扰各 +1。干扰可降低敌方远射威力。',
  动力: '每两级使新舰速度 +1，每日能源收入 +1。',
  工业: '每两级增加 1 点每日合金产能，受矿产供应限制。四级起稀有元素产出加速。',
  生态: '每级增加 4 点殖民地宜居度，每两级增加粮食产出。',
  商贸: '每级使每条有效商路的基础贸易收入 +1。',
  社会: '缩短占领地的文化融合时间。二级起提高殖民地支持度。',
  遗产: '每两级使每日研究产出 +1。',
}
const perks = {
  泰坦工程: '解锁泰坦，可部署裂界重炮。',
  蜂群船坞: '新舰合金成本降至约三分之二，解锁蜂巢母舰。',
  重力炮: '新舰攻击额外 +1。',
  追猎矩阵: '攻击速度至少 4 的舰船时威力 +2。',
  相位壁垒: '新舰防御额外 +2。',
  逆向工程: '星系交火中每损失一艘舰船，回收 2 研究点。',
  静默舰队: '新舰干扰额外 +1。',
  先知阵列: '新舰探测额外 +2。',
  瞬跃: '新舰速度额外 +1。',
  喷流回收: '每日能源收入额外 +3。',
  星环铸造: '每日合金产能额外 +3。',
  纳米复原: '驻港维修额外恢复 2 点耐久。',
  人工摇篮: '殖民地宜居度提升到 100。',
  迁徙船团: '人口迁徙周期缩短至 3 天。',
  星际银行: '每条商路基础贸易收入额外 +3。',
  武装商队: '商队可自行击退海盗，回收 3 合金。',
  多族共治: '缓解异族统治造成的民心压力。',
  战时内阁: '每日指令上限 +2。',
  恒星采集器: '每日能源 +6、研究 +4。',
  深空避难所: '抵御危机的常规冲击与失败时的晶体、合金损失。',
}
const foundations = { 舰工: '导弹', 火控: '激光', 防护: '护盾', 电子: '隐身', 动力: '跃迁', 工业: '航母' }
const esc = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const icon = (d) => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>'
const ready = (n, path, i) => n.research.tree[path].length >= i
const modernOnly = (s, h) => s.ruleset < 29 && (h.points || h.doctrine === '蜂群船坞')
// Already adopted doctrines are permanent, even if the government later changes its plans.
function topicIndex(s, n, yard, path, rank) {
  if (rank !== 6) return rank - 1
  const learned = n.research.tree[path][5]
  return learned ? s.age.tree[path].indexOf(learned) : yard.fork === '乙' ? 6 : 5
}

function hullStatus(s, n, yard, spec, name, copies) {
  const compact = copies === undefined
  if (modernOnly(s, spec)) return compact ? '新版图纸' : '本局未引入'
  if (yard.available.includes(name)) return spec.unique && copies ? '旗舰在役' : '已解锁'
  if (spec.doctrine && ready(n, '舰工', 6)) return compact ? '已互斥' : '路线互斥'
  if (yard.next === name) return '研究中'
  if (n.agent.project === name) return compact ? '研发目标' : '前置研究中'
  if (!compact) return '未解锁'
  if (spec.doctrine) return name === '泰坦' ? '舰工甲' : '舰工乙'
  return spec.points ? '专项' : '舰工 ' + spec.needs.舰工
}

function fleetGraph(s, n, yard, catalog, selected) {
  const active = (name) => yard.available.includes(name)
  const lines = links
    .map(([name, d]) => '<path d="' + d + '" class="' + (active(name) ? 'lit' : '') + '"/>')
    .join('')
  const nodes = Object.entries(ships).map(([name, [col, row, path]]) => {
    const spec = catalog[name]
    const owned = active(name)
    const excluded = spec.doctrine && ready(n, '舰工', 6) && !owned
    const status = hullStatus(s, n, yard, spec, name)
    return `<button data-hull="${name}" style="grid-area:${row}/${col}" class="rd-node ${owned ? 'lit' : excluded ? 'blocked' : ''}" aria-pressed="${name === selected}">
      <svg viewBox="0 0 40 40" aria-hidden="true"><path d="${path}" fill-rule="evenodd"/></svg>
      <span>${name}<small>${owned ? '✓ ' : ''}${status}</small></span></button>`
  })
  return `<div class="rd-graph"><svg class="rd-lines" aria-hidden="true" viewBox="0 0 300 500" preserveAspectRatio="none">${lines}</svg>${nodes.join('')}
    <span class="rd-fork">甲　或　乙</span></div>`
}

function branchGraph(s, n, yard, choice) {
  return (
    '<div class="rd-branches">' +
    Object.entries(s.age.tree)
      .map(([path, names]) => {
        const known = n.research.tree[path]
        return (
          `<div class="rd-track"><b>${esc(path)}<small>${known.length} / 6</small></b>` +
          names
            .map((name, i) => {
              const done = known.includes(name)
              const next = yard.next === path && i === topicIndex(s, n, yard, path, known.length + 1)
              const status = done ? 'lit' : known.length === 6 ? 'blocked' : next ? 'pending' : ''
              return `<button class="${status}" data-topic="${esc(path)}-${i}" aria-pressed="${choice === path + '-' + i}">${i > 4 ? (i === 5 ? '甲 ' : '乙 ') : ''}${esc(name)}</button>`
            })
            .join('') +
          '</div>'
        )
      })
      .join('') +
    '</div>'
  )
}
function need(path, rank, done, text) {
  return `<button class="rd-need ${done ? 'lit' : ''}" data-topic="${esc(path)}-${rank - 1}">${done ? '✓' : '◇'} ${esc(text || path + ' ' + rank)}</button>`
}
function detail(s, c, yard, catalog, selected) {
  const n = s.nations[c],
    spec = catalog[selected]
  const [stats, alloy, rare] = yard.designs[selected]
  const ore = Math.floor(stats.reduce((a, b) => a + b, 0) / 2)
  const copies = s.ships.filter((f) => f.of === c && f.name === selected).length
  const legacy = modernOnly(s, spec)
  const unlocked = yard.available.includes(selected)
  const route = yard.routes?.[selected]
  const status = hullStatus(s, n, yard, spec, selected, copies)
  const oldTitan = s.ruleset < 29 && selected === '泰坦'
  const weapon = oldTitan ? n.agent.weapon : spec.weapon || n.agent.weapon
  const effect = oldTitan ? '大型重装旗舰，每国同时限一艘。' : ships[selected][4]
  const req = Object.entries(spec.needs).map(([path, rank]) => {
    if (spec.doctrine) return need('舰工', selected === '泰坦' ? 6 : 7, unlocked, spec.doctrine)
    return need(path, topicIndex(s, n, yard, path, rank) + 1, ready(n, path, rank), path + ' ' + rank)
  })
  if (spec.prior) {
    const met = yard.available.includes(spec.prior)
    req.unshift(
      `<button class="rd-need ${met ? 'lit' : ''}" data-hull="${spec.prior}">${met ? '✓' : '◇'} ${spec.prior}</button>`,
    )
  }
  const costs = [
    ['矿', ore, n.bank[0]],
    ['能', 3, n.bank[1]],
    ['合金', alloy, n.economy.alloy],
    ['稀有', rare, n.economy.rare],
  ]
  return `<div class="rd-title"><strong>${selected}</strong><span class="${unlocked ? 'lit' : ''}">${status}</span></div>
    <div class="rd-sub">${ships[selected][3]}　·　${esc(weapon)}${spec.unique ? '　·　限役 1 艘' : ''}</div>
    <p>${effect}</p>
    <div class="rd-values" aria-label="新造舰属性">${['攻击', '防御', '速度', '射程', '探测'].map((k, i) => `<span>${k}<b>${stats[i]}</b></span>`).join('')}<span>耐久<b>${6 + 3 * stats[1]}</b></span></div>
    <div class="rd-requires"><label>前置</label>${req.join('') || '初始可用'}</div>
    ${route ? `<div class="rd-requires"><label>待研</label>${route[0]} 项　合计至少 ${route[1]} 研究点、${route[2]} 晶</div>` : ''}
    ${spec.points && route?.[0] !== 1 ? `<div class="rd-requires"><label>专项</label>${route ? '已含 ' : ''}${spec.points} 研究点　${spec.crystals} 晶</div>` : ''}
    <div class="rd-requires"><label>造价</label>${costs.map(([k, v, b]) => `<span class="${b < v ? 'short' : ''}">${v} ${k}</span>`).join('')}</div>
    <div class="rd-requires"><label>新造</label>${esc(n.agent.plating)}　·　${legacy ? '新版设计预览' : '同型在役 ' + copies + ' 艘'}</div>`
}
function topicDetail(s, n, yard, catalog, choice) {
  const [path, code] = choice.split('-'),
    index = Number(code),
    level = Math.min(6, index + 1)
  const names = s.age.tree[path],
    name = names[index],
    learned = n.research.tree[path]
  const done = learned.includes(name),
    blocked = !done && learned.length === 6
  const pending = yard.next === path && index === topicIndex(s, n, yard, path, learned.length + 1)
  const status = done ? '已掌握' : blocked ? '路线互斥' : pending ? '研究中' : '待研究'
  const hulls = Object.entries(catalog).filter(
    ([, item]) => !modernOnly(s, item) && (item.doctrine ? item.doctrine === name : item.needs[path] === level),
  )
  const legacy = { 蜂群船坞: '新舰合金成本降至约三分之二。', 泰坦工程: '解锁泰坦，每国限役一艘。' }
  const perk = (s.ruleset < 29 && legacy[name]) || perks[name]
  const requirement =
    level > 1 ? need(path, level - 1, learned.length >= level - 1, names[level - 2]) : '初始路线'
  const next = names.slice(level, level === 5 ? 7 : level === 6 ? 6 : level + 1)
  return `<div class="rd-title"><strong>${esc(name)}</strong><span class="${done ? 'lit' : ''}">${status}</span></div>
     <div class="rd-sub">${esc(path)}　/　第 ${level} 级${level === 6 ? (index === 5 ? ' · 甲' : ' · 乙') : ''}</div>
     <p>${esc(branches[path])}</p>
     ${perk ? `<p class="rd-effect">${esc(perk)}</p>` : ''}
     ${level === 2 && foundations[path] ? `<p class="rd-effect">基础科技 · ${foundations[path]}</p>` : ''}
     <div class="rd-requires"><label>前置</label>${requirement}</div>
     ${pending ? `<div class="rd-requires"><label>消耗</label>${yard.cost[0]} 研究点　${yard.cost[1]} 晶</div>` : ''}
     ${next.length ? `<div class="rd-requires"><label>后续</label>${next.map((v, i) => need(path, level + i + 1, learned.includes(v), v)).join('')}</div>` : ''}
     ${level === 6 ? `<div class="rd-requires"><label>互斥</label>${need(path, index === 5 ? 7 : 6, false, names[index === 5 ? 6 : 5])}</div>` : ''}
     ${hulls.length ? `<div class="rd-requires"><label>舰型</label>${hulls.map(([h]) => `<button data-hull="${h}">${h} ›</button>`).join('')}</div>` : ''}`
}

export function researchViewer() {
  const modal = document.createElement('dialog')
  modal.className = 'research-viewer'
  modal.setAttribute('aria-labelledby', 'rd-name')
  modal.innerHTML = `<div class="rd-top">
    <strong id="rd-name">${icon('M12 2L22 8V16L12 22L2 16V8Z M2 8L12 14L22 8M12 14V22M12 2V8L7 11M12 8L17 11')} 科技树</strong>
    <select aria-label="查看国家"></select><span class="rd-date"></span>
    <button data-dismiss title="关闭科技树" aria-label="关闭科技树">${icon('M5 5L19 19M19 5L5 19')}</button></div>
    <div class="rd-menu"><button data-page="hulls">舰船图谱</button><button data-page="topics">基础研究</button><div class="rd-queue"></div></div>
    <div class="rd-columns">
      <div class="rd-matrix"></div>
      <div class="rd-inspect">
        <div class="rd-hangar">
          <div class="rd-orbit"></div><canvas tabindex="0" aria-label="舰船三维预览，拖动或使用方向键旋转"></canvas>
          <div class="rd-missing">当前设备无法显示三维模型</div>
          <div class="rd-camera"><button data-spin>${icon('M5 5L2 9L7 10 M3 9A9 9 0 1 1 4 16')}</button>
            <button data-magnify="-1" aria-label="缩小模型" title="缩小模型">${icon('M5 12H19')}</button>
            <button data-magnify="1" aria-label="放大模型" title="放大模型">${icon('M5 12H19M12 5V19')}</button>
            <button data-reset aria-label="复位镜头" title="复位镜头">${icon('M4 9V4H9M15 4H20V9M20 15V20H15M9 20H4V15M9 12H15M12 9V15')}</button>
          </div>
        </div>
        <div class="rd-details"></div>
      </div>
    </div>`
  document.body.append(modal)
  const get = (q) => modal.querySelector(q)
  const seat = get('select'),
    matrix = get('.rd-matrix'),
    details = get('.rd-details')
  let day,
    names,
    colors,
    c,
    hangar,
    current = '焚天神兵',
    topic = '舰工-0',
    page = 'hulls'
  function paint() {
    const s = day.state,
      n = s.nations[c],
      { yards, catalog } = day.shipyard
    const yard = yards[c],
      r = n.research
    modal.dataset.page = page
    modal.style.setProperty('--empire', colors[c])
    const tab = get('[data-page=hulls]'),
      basic = get('[data-page=topics]')
    tab.textContent = '舰船图谱　' + yard.available.length + ' 已解锁'
    basic.textContent = '基础研究　' + r.count + ' / 60'
    for (const el of [tab, basic]) el.setAttribute('aria-pressed', String(el.dataset.page === page))
    get('.rd-date').textContent = '第 ' + s.turn + ' 天' + (n.dead ? ' · 已覆灭' : '')
    const next = yard.next
    const frontier = next==='前沿研究'
    const namesInPath = s.age.tree[next]
    const index = namesInPath ? topicIndex(s, n, yard, next, r.tree[next].length + 1) : -1
    const works = ['环世界','戴森球','空间封锁','时空星门','物质重构','维度跃迁']
    const caption = frontier ? (works[r.cycles] || '前沿 '+(r.cycles-5)) : namesInPath ? namesInPath[index] : next
    get('.rd-queue').innerHTML =
      !next || n.dead
        ? n.dead
          ? '研究终止'
          : '研究已完成'
        : `<button ${frontier?'data-page="topics"':namesInPath ? 'data-topic="' + esc(next) + '-' + index + '"' : 'data-hull="' + esc(next) + '"'} title="研究点储备 ${r.points} · 定位当前研究">
        <span>在研　<b>${esc(caption)}</b></span>
        <progress aria-label="研究进度" value="${Math.min(r.points, yard.cost[0])}" max="${yard.cost[0]}"></progress>
        <span>${Math.min(r.points, yard.cost[0])} / ${yard.cost[0]}　${n.bank[2] < yard.cost[1] ? '缺晶' : '+' + (n.economy.science || 0) + '/日'}</span></button>`
    const graph = page === 'hulls'
    const focus = modal.contains(document.activeElement) ? document.activeElement?.dataset : null
    matrix.innerHTML = graph ? fleetGraph(s, n, yard, catalog, current) : branchGraph(s, n, yard, topic)
    details.innerHTML = graph ? detail(s, c, yard, catalog, current) : topicDetail(s, n, yard, catalog, topic)
    get('.rd-hangar').hidden = !graph
    if(!graph && r.era){
      details.innerHTML+='<div class="rd-requires"><label>时代</label>'+esc(r.era)+'</div>'+
        '<div class="rd-requires"><label>前沿</label>'+works.map((k,i)=>'<span class="'+(r.wonders.includes(k)?'lit':'')+'">'+(r.wonders.includes(k)?'✓ ':'')+k+'</span>').join('')+'</div>'+
        (frontier?'<p>完成六项工程后可持续研发。新舰攻击与矿产按研究轮次的平方根递增。</p>':'')
    }
    if (graph) {
      hangar ||= createHangar(get('.rd-hangar'))
      hangar.show(current, colors[c], yard.designs[current][0])
    } else hangar?.pause()
    if (focus?.topic || focus?.hull) matrix.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true })
  }
  function refresh(frame, roster, palette, initial) {
    if (!frame.shipyard || !frame.state.age || !Object.keys(roster).length) {
      modal.close()
      return
    }
    day = frame
    colors = palette
    if (initial || !names || JSON.stringify(roster) !== JSON.stringify(names)) {
      names = roster
      c = Object.hasOwn(names, initial) ? initial : Object.hasOwn(names, c) ? c : Object.keys(names)[0]
      seat.replaceChildren(...Object.entries(names).map(([k, name]) => new Option(name, k)))
      seat.value = c
      seat.disabled = seat.length === 1
    }
    paint()
  }
  seat.onchange = () => {
    c = seat.value
    paint()
  }
  modal.addEventListener('click', (event) => {
    const button = event.target.closest('button')
    if (!button) return
    const data = button.dataset
    if (data.dismiss != null) return modal.close()
    if (!data.hull && !data.topic && !data.page) return
    page = data.page || (data.hull ? 'hulls' : 'topics')
    if (data.hull) current = data.hull
    if (data.topic) topic = data.topic
    paint()
    get('.rd-inspect').scrollTop = 0
    if (!data.page)
      matrix.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    else get('.rd-columns').scrollTop = 0
  })
  modal.addEventListener('close', () => {
    hangar?.pause()
    document.body.classList.remove('research-open')
  })
  return {
    get active() {
      return modal.open
    },
    open(frame, roster, palette, initial) {
      if (!frame.shipyard) return
      modal.showModal()
      document.body.classList.add('research-open')
      refresh(frame, roster, palette, initial)
    },
    refresh,
  }
}
