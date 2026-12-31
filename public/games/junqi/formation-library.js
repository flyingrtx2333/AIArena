import { confirmAction } from '/shared/dialog.js'
import { english } from '/shared/locale.js'

const localKey = 'junqi.formations'
const lastLayout = 'junqi.guestLayout'
const label = (zh, en) => english ? en : zh

// Relative formation order works for any of the four seats. Never store a board.
export function guestLayout() {
  try { return JSON.parse(localStorage.getItem(lastLayout)) } catch { return null }
}

export function rememberLayout(pieces) {
  try { localStorage.setItem(lastLayout, JSON.stringify(pieces)) } catch { /* Storage unavailable. */ }
}

function localItems(valid) {
  const stored = localStorage.getItem(localKey)
  if (stored !== null) return JSON.parse(stored)
  const legacy = JSON.parse(localStorage.getItem('junqi.formation') || 'null')
  return valid(legacy) ? [{ name: label('原有阵型', 'Original'), pieces: legacy }] : []
}

export function formationLibrary({ api, notice, pieces, valid, apply }) {
  const dialog = document.getElementById('formation-library')
  const list = dialog.querySelector('#formation-list')
  const form = dialog.querySelector('form')
  const input = form.querySelector('input')
  const info = dialog.querySelector('#formation-info')
  const close = dialog.querySelector('#formation-close')
  let saving, ref, items, pending = false
  close.onclick = () => dialog.close()
  dialog.oncancel = e => { if (pending) e.preventDefault() }
  input.placeholder = label('阵型名称', 'Formation name')
  input.setAttribute('aria-label', input.placeholder)
  close.setAttribute('aria-label', label('关闭', 'Close'))
  form.querySelector('button').textContent = label('保存', 'Save')

  async function run(fn) {
    if (pending) return
    pending = true
    info.textContent = ''
    try {
      await fn()
    } catch (e) {
      info.textContent = e.message || label('操作失败，请重试', 'Please try again')
    } finally {
      pending = false
    }
  }

  function finish(text) {
    dialog.close()
    notice(text)
  }

  async function save(name, ranks) {
    name = name.trim()
    if (!name) return input.focus()
    if (!valid(ranks)) throw Error(label('阵型无效', 'Invalid formation'))
    const old = items.find(item => item.name === name)
    if (old && !await confirmAction({
      title: label('覆盖阵型？', 'Replace formation?'), message: name, action: label('覆盖', 'Replace'),
    })) return
    if (ref) {
      await api('formations', { action: 'save', ref, name, revision: old?.revision, pieces: ranks })
    } else {
      const next = [{ name, pieces: ranks }, ...items.filter(item => item !== old)]
      localStorage.setItem(localKey, JSON.stringify(next))
    }
    finish(ref ? label('阵型已保存到账号', 'Saved to account') : label('阵型已保存到本机', 'Saved on this device'))
  }

  async function remove(item) {
    if (!await confirmAction({
      title: label('删除阵型？', 'Delete formation?'), message: item.name, action: label('删除', 'Delete'),
    })) return
    const next = items.filter(row => row !== item)
    if (ref) await api('formations', { action: 'delete', ref, ...item })
    else localStorage.setItem(localKey, JSON.stringify(next))
    items = next
    render()
  }

  async function load(item) {
    const saved = ref ? await api('formations', { action: 'load', ref, ...item }) : item
    if (!valid(saved.pieces)) throw Error(label('阵型无效', 'Invalid formation'))
    apply(saved.pieces)
    finish(label('已载入', 'Loaded') + ' · ' + item.name)
  }

  function row(item, local = false) {
    const line = document.createElement('div')
    const name = document.createElement('span')
    name.textContent = item.name
    name.translate = false
    line.append(name)
    function button(text, fn, kind = '') {
      const b = document.createElement('button')
      b.className = kind
      b.textContent = text
      b.onclick = () => run(fn)
      line.append(b)
    }
    if (local) button(label('导入账号', 'Import'), () => save(item.name, item.pieces))
    else {
      if (saving) button(label('覆盖', 'Replace'), () => save(item.name, pieces()))
      else button(label('载入', 'Load'), () => load(item))
      button(label('删除', 'Delete'), () => remove(item), 'remove')
    }
    return line
  }

  function render() {
    list.replaceChildren(...items.map(item => row(item)))
    if (!items.length && !saving) info.textContent = label('暂无已保存的阵型', 'No saved formations')
    if (ref) {
      // Never upload a shared device's local formations without an explicit choice.
      let local
      try { local = localItems(valid) } catch { return }
      if (!local.length) return
      const details = document.createElement('details')
      const summary = document.createElement('summary')
      summary.textContent = label('从本机导入', 'Import from device')
      details.append(summary, ...local.map(item => row(item, true)))
      list.append(details)
    }
  }

  form.onsubmit = e => {
    e.preventDefault()
    run(() => save(input.value, pieces()))
  }
  return isSave => run(async () => {
    saving = isSave
    dialog.querySelector('h2').textContent = saving ? label('保存阵型', 'Save formation') : label('载入阵型', 'Load formation')
    const scope = dialog.querySelector('#formation-scope')
    scope.textContent = ''
    form.hidden = true
    list.replaceChildren()
    info.textContent = label('正在读取…', 'Loading…')
    dialog.showModal()
    const data = await api('formations', { action: 'list' })
    if (!dialog.open) return
    ref = data.ref
    items = ref ? data.items : localItems(valid)
    scope.textContent = ref ? label('我的账号', 'My account') : label('本机', 'This device')
    info.textContent = ''
    form.hidden = !saving
    render()
    if (saving) {
      let i = 1
      do { input.value = label('阵型 ', 'Formation ') + i++ } while (items.some(item => item.name === input.value))
      input.select()
    }
  })
}
