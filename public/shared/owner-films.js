import { english } from './locale.js'
import { escHtml as esc } from './providers-modal.js'
import { confirmAction } from './dialog.js'
import { revealCovers } from './navigation.js'

// Published covers reuse the lobby cache. Staged and hidden files stay owner-only.
function cover(f, staged = false) {
  const src = staged || f.hidden
    ? '/api/films/covers/' + encodeURIComponent(f.cover)
    : '/highlights/' + encodeURIComponent(f.id) + '.webp?v=' + encodeURIComponent(f.cover.split('.')[0])
  return `<img class="of-cover" src="${src}" alt="" width="80" height="45" loading="lazy">`
}

export async function mountFilms(panel, api, data, view = {}) {
  if (!panel.isConnected) return
  panel.innerHTML = `<div class="oc-filters of-tools">
    <input type="search" placeholder="搜索集锦" title="搜索标题、游戏或期数" aria-label="搜索集锦">
    <select aria-label="上架状态"><option value="">全部状态</option><option value="show">已上架</option><option value="hide">已下架</option></select>
    <select class="of-order" aria-label="${english ? 'Sort videos' : '集锦排序'}">
      <option value="">${english ? 'Default order' : '默认排序'}</option>
      <option value="day">${english ? 'Last 24 hours' : '近 24 小时'} ↓</option>
      <option value="plays">${english ? 'All views' : '总播放量'} ↓</option>
    </select>
    <button type="button" data-op="new">新增集锦</button></div>
    <div class="of-editor"></div><div class="of-message" role="status"></div>
    <div class="of-list"><div class="of-row oc-columns">
      <span>集锦</span><span>播放量</span><span>近 24 小时</span><span>状态</span><span>操作</span>
    </div><div class="of-items"></div></div>`
  const find = s => panel.querySelector(s)
  const list = find('.of-items'), editor = find('.of-editor'), message = find('.of-message')
  const query = find('input'), filter = find('select')
  const button = (op, label) => `<button type="button" data-op="${op}"${op === 'delete' ? ' class="oc-red"' : ''}>${label}</button>`
  query.value = view.query || ''
  filter.value = view.filter || ''
  const order = find('.of-order')
  order.value = view.order || ''
  order.onchange = render
  function render() {
    Object.assign(view,{query:query.value,filter:filter.value,order:order.value})
    const term = query.value.trim().toLowerCase()
    const rows = data.films.filter(f => (!filter.value || filter.value === (f.hidden ? 'hide' : 'show')) &&
      [f.title, f.game, f.episode, f.id].join(' ').toLowerCase().includes(term))
    if (order.value) rows.sort((a,b)=>b[order.value]-a[order.value])
    list.innerHTML = rows.map(f => `<article class="of-row" data-film="${esc(f.id)}">
      <div class="of-info">${cover(f)}<div>
        <b title="${esc(f.title)}" translate="no">${esc(f.title)}</b>
        <small>${esc(f.game)} · ${esc(f.episode)}</small>
      </div></div>
      <div class="of-metrics">
        <span><small class="oc-mobile">播放 </small>${f.plays.toLocaleString()}</span>
        <span><small class="oc-mobile">近 24 小时 </small>+${f.day.toLocaleString()}</span>
      </div>
      <span class="of-state ${f.hidden ? 'of-off' : 'oc-green'}">${f.hidden ? '已下架' : '已上架'}</span>
      <div class="of-actions">${button('edit','编辑')}${f.hidden ? button('publish','上架') : button('hide','下架')}${button('delete','删除')}</div>
    </article>`).join('') || '<p class="oc-status">没有符合条件的集锦</p>'
    revealCovers(list)
  }
  function edit(f, adding) {
    if (!f) {
      editor.replaceChildren()
      message.textContent = '暂无待发布素材。请先使用发布工具的 --stage 选项导入视频和封面。'
      return
    }
    editor.innerHTML = `<form data-id="${esc(f.id)}">
      ${adding ? '<label class="of-source">待发布素材<select name="asset">' + data.available.map(a =>
        '<option value="'+esc(a.id)+'" '+(a.id===f.id?'selected':'')+'>'+esc(a.title)+' · '+esc(a.id)+'</option>').join('')+'</select></label>' : ''}
      ${cover(f, adding)}
      <label class="of-title">标题<input name="title" required maxlength="100"></label>
      <label>游戏<input name="game" required maxlength="40"></label>
      <label>期数<input name="episode" required maxlength="30"></label>
      <div class="of-actions"><button type="submit">${adding?'添加并上架':'保存'}</button>${button('cancel','取消')}</div>
    </form>`
    revealCovers(editor)
    const form = editor.querySelector('form')
    for (const key of ['title','game','episode']) form.elements[key].value = f[key]
    if (adding) form.elements.asset.onchange = e => edit(data.available.find(a=>a.id===e.target.value), true)
    form.onsubmit = e => {
      e.stopPropagation()
      e.preventDefault()
      save(adding?'add':'edit', f.id, form.querySelector('[type=submit]'), Object.fromEntries(new FormData(form)))
    }
    form.elements.title.focus({ preventScroll:true })
    editor.scrollIntoView({ block:'nearest' })
  }
  let busy = false
  async function save(action, id, trigger, fields = {}) {
    if (busy) return
    busy = true
    trigger.setAttribute('aria-busy', 'true')
    panel.inert = true
    message.textContent = ''
    try {
      data = await api('films/manage', {action,id,version:data.version,...fields})
      if (!panel.isConnected) return
      editor.replaceChildren()
      if (action === 'add') query.value = filter.value = ''
      render()
      message.textContent = '已保存'
    } catch (e) { message.textContent = e.message }
    finally {
      trigger.removeAttribute('aria-busy')
      panel.inert = busy = false
    }
  }
  query.oninput = filter.onchange = render
  panel.onclick = async e => {
    const b = e.target.closest('[data-op]')
    if (!b || busy) return
    const op = b.dataset.op
    message.textContent = ''
    if (op === 'cancel') return editor.replaceChildren()
    if (op === 'new') return edit(data.available[0], true)
    const f = data.films.find(f => f.id === b.closest('article').dataset.film)
    if (op === 'edit') return edit(f, false)
    if (op === 'delete' || op === 'hide') {
      const del = op === 'delete'
      if (!await confirmAction({title:b.textContent+'《'+f.title+'》？',action:b.textContent,
        message:del?'从集锦列表移除，保留素材和播放记录，可从新增集锦恢复。':'观众将无法从大厅打开此视频，可随时重新上架。'})) return
    }
    await save(op,f.id,b)
  }
  render()
}
