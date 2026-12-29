import { confirmAction } from './dialog.js'
import { english, t } from './locale.js'
import { escHtml as esc } from './model-text.js'

const text = (zh, en) => english ? en : zh
const tabs = {pools:text('词风参考','Phrases'), banned:text('禁用词','Blocked'), cooldown_groups:text('冷却组','Cooldowns')}
const moods = {win:text('占优','Winning'), lose:text('吃亏','Losing'), banter:text('起哄','Banter'), team:text('队友专属','Teammates only')}
const remove = text('移除','Remove')
const add = text('添加词条','Add phrase')

export function mountSlang(panel, catalog, snapshot, view, api) {
  // Keep unsaved edits when visiting other sections of the same owner dialog.
  if (!view.draft) Object.assign(view, {snapshot, draft:structuredClone(snapshot.data)})
  view.tab ??= 'pools'
  view.game ??= ''
  const games = new Map(catalog.filter(g => !g.status || g.status === 'live').map(g => [g.id, t(g.title)]))
  for (const key of Object.keys(view.draft.games || {})) if (!games.has(key)) games.set(key, key)
  panel.innerHTML = `<div class="sl-tools">
    <div class="sl-tabs">${Object.entries(tabs).map(([id,label]) =>
      `<button type="button" data-section="${id}">${label}</button>`).join('')}</div>
    <input type="search" class="sl-search" placeholder="${text('搜索当前词池','Find phrase')}" aria-label="${text('搜索当前词池','Find phrase')}">
    <select aria-label="${text('词池范围','Phrase scope')}">
      <option value="">${text('通用词池','All games')}</option>
      ${[...games].map(([id,name]) => `<option value="${esc(id)}">${esc(name)} · ${text('扩展','Extra')}</option>`).join('')}
    </select>
    <button type="button" class="sl-new">＋ ${text('新增冷却组','New group')}</button>
  </div>
  <div class="sl-list"></div>
  <span class="sl-empty" hidden>${text('未找到匹配的词','No matching phrases')}</span>
  <div class="sl-foot">
    <label>${text('版本','Version')}<input maxlength="32" autocomplete="off" spellcheck="false"></label>
    <span role="status"></span>
    <button type="button" class="sl-reload">${text('重新载入','Reload')}</button>
    <button type="button" class="sl-save">${text('保存词库','Save')}</button>
  </div>`
  const get = sel => panel.querySelector(sel)
  const list = get('.sl-list'), picker = get('select'), newGroup = get('.sl-new')
  const version = get('.sl-foot input'), status = get('[role=status]'), save = get('.sl-save')
  const dirty = () => JSON.stringify(view.draft) !== JSON.stringify(view.snapshot.data)
    || [...list.querySelectorAll('input')].some(input => input.value.trim())
  function update(message = '', error = false) {
    const changed = dirty()
    save.disabled = !changed || view.busy
    status.classList.toggle('oc-red', error || view.snapshot.fallback)
    status.textContent = message || (view.snapshot.fallback ? text('文件不可用，当前为内置词库','Using fallback vocabulary')
      : changed ? text('有未保存的修改','Unsaved changes') : '')
  }

  function words(key) {
    const {draft, tab, game} = view
    if (tab === 'cooldown_groups') return draft.cooldown_groups[key]
    if (tab === 'banned') return draft.banned
    return (game ? draft.games?.[game] : draft.pools)?.[key] || []
  }
  function replace(key, items) {
    const {draft, tab, game} = view
    if (tab === 'cooldown_groups') draft.cooldown_groups[key] = items
    else if (tab === 'banned') draft.banned = items
    else if (!game) draft.pools[key] = items
    else {
      const games = draft.games ??= {}
      const pool = games[game] ??= {}
      if (items.length) pool[key] = items
      else delete pool[key]
      if (!Object.keys(pool).length) delete games[game]
    }
  }
  function row(key, label, group = false) {
    const items = words(key)
    return `<section class="sl-row" data-key="${key}">
      <div class="sl-kind">${label}${group ? '' : `<small>${items.length}</small>`}</div>
      <div class="sl-tags" translate="no">${items.map((word,i) =>
        `<button type="button" data-word="${i}" aria-label="${remove} ${esc(word)}"><span>${esc(word)}</span>×</button>`).join('')}
        <div class="sl-entry"><input autocomplete="off" aria-label="${label} ${add}" placeholder="${add}">
        <button type="button" data-add aria-label="${add}">＋</button></div>
      </div>
      ${group ? `<button type="button" class="sl-delete" aria-label="${text('删除冷却组','Delete group')} ${label}">×</button>` : ''}
    </section>`
  }
  const query = get('.sl-search')
  query.value = view.query || ''
  function filter() {
    view.query = query.value
    const term = query.value.trim().toLowerCase()
    for (const row of list.querySelectorAll('.sl-row')) {
      let matches = !term
      for (const button of row.querySelectorAll('[data-word]')) {
        button.hidden = !button.firstElementChild.textContent.toLowerCase().includes(term)
        if (!button.hidden) matches = true
      }
      row.hidden = !matches
    }
    get('.sl-empty').hidden = !term || !!list.querySelector('.sl-row:not([hidden])')
  }
  query.oninput = filter
  function draw() {
    for (const b of panel.querySelectorAll('[data-section]')) b.setAttribute('aria-pressed', b.dataset.section === view.tab)
    picker.hidden = view.tab !== 'pools'
    picker.value = view.game
    newGroup.hidden = view.tab !== 'cooldown_groups'
    version.value = view.draft.version
    if (view.tab === 'pools') list.innerHTML = Object.entries(moods).map(([key,label]) => row(key,label)).join('')
    else if (view.tab === 'banned') list.innerHTML = row('banned',tabs.banned)
    else list.innerHTML = `<p>${text('同组任一词出现后，整组冷却。军棋看最近 12 句。','Any phrase cools down its group. Junqi checks the last 12 lines.')}</p>`
      + view.draft.cooldown_groups.map((_, i) => row(i, String(i+1).padStart(2,'0'), true)).join('')
    filter()
    update()
  }
  function collect() {
    for (const input of list.querySelectorAll('input')) {
      const key = input.closest('[data-key]').dataset.key
      const entries = input.value.split(/[、\n;；]/).map(w => w.trim()).filter(Boolean)
      if (entries.length) replace(key, [...new Set([...words(key), ...entries])])
    }
  }
  function changeTab(tab, game) {
    collect()
    Object.assign(view, {tab, game})
    draw()
    list.scrollTop = 0
  }
  get('.sl-tabs').onclick = e => {
    if (e.target.dataset.section) changeTab(e.target.dataset.section, view.game)
  }
  picker.onchange = () => changeTab('pools', picker.value)
  version.oninput = () => { view.draft.version = version.value; update() }
  list.oninput = () => update()
  list.onpaste = e => {
    const value = e.clipboardData?.getData('text/plain')
    if (!e.target.matches('input') || !value?.includes('\n')) return
    e.preventDefault()
    e.target.setRangeText(value.trim().replace(/\r?\n/g, '、'), e.target.selectionStart, e.target.selectionEnd, 'end')
    update()
  }
  list.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing && e.target.matches('input')) {
      e.preventDefault()
      e.target.nextElementSibling.click()
    }
  }
  list.onclick = e => {
    const button = e.target.closest('button')
    if (!button) return
    const key = button.closest('[data-key]').dataset.key
    collect()
    if (button.matches('.sl-delete')) view.draft.cooldown_groups.splice(Number(key), 1)
    else if (button.hasAttribute('data-word')) replace(key, words(key).filter((_, i) => i !== Number(button.dataset.word)))
    draw()
    if (button.hasAttribute('data-add')) get(`[data-key="${key}"] input`).focus()
  }
  newGroup.onclick = () => {
    collect()
    query.value = ''
    view.draft.cooldown_groups.unshift([])
    draw()
    list.scrollTop = 0
    get('.sl-list input').focus()
  }
  async function sync(write) {
    if (view.busy) return
    if (!write && dirty() && !await confirmAction({
      title:text('放弃未保存的修改？','Discard unsaved changes?'),
      message:text('将载入最近保存的词库。','The last saved vocabulary will be restored.'),
      action:text('重新载入','Reload'),
    })) return
    collect()
    view.busy = panel.inert = true
    try {
      const data = view.draft
      const payload = write ? {action:'set-slang',revision:view.snapshot.revision,
        data:{...data,version:data.version.trim(),cooldown_groups:data.cooldown_groups.filter(group => group.length)}} : {action:'slang'}
      update(write ? text('保存中…','Saving…') : text('正在载入…','Loading…'))
      const next = await api('providers', payload)
      if (!next.revision || !next.data) throw Error(text('请重新载入词库','Reload vocabulary'))
      Object.assign(view, {snapshot:next, draft:structuredClone(next.data)})
      if (view.game && !games.has(view.game)) view.game = ''
      draw()
      if (write) update(text('已保存，下一句生效','Saved for the next line'))
    } catch (err) {
      draw()
      update(err.message, true)
    } finally {
      view.busy = panel.inert = false
      save.disabled = !dirty()
    }
  }
  save.onclick = () => sync(true)
  get('.sl-reload').onclick = () => sync(false)
  draw()
  return () => {
    if (!view.busy) {
      collect()
      if (!dirty()) delete view.draft
    }
  }
}
