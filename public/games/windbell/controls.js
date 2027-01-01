import { createModelPicker, shortModelName } from '/shared/providers-modal.js'
import { createUsageModal } from '/shared/usage-modal.js'
import { clearLineupUndo, lineupRows, openLineupPicker, validateLineup } from '/shared/lineup.js'
import { showError } from '/shared/dialog.js'
import { cast, campusCast, rounds } from './experiment.js'

const $ = (id) => document.getElementById(id)
const picker = createModelPicker()
const names = cast.map(([name]) => name)
export const colors = Object.fromEntries(
  names.map((name, i) => [name, ['#58e0ba', '#ffc674', '#92b9ff', '#ee8dd2'][i % 4]])
)
export const caption = (key) => (key === 'local' ? '本地散步' : shortModelName(key.split('|').pop()))
export const usage = createUsageModal({ game: 'windbell', seatColors: colors })
const base = '/api/games/windbell/'
export async function api(path, body) {
  const response = await fetch(
    base + path,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}
  )
  const data = await response.json()
  if (!response.ok) throw Error(data.error || '读取风铃镇对局失败')
  return data
}
export function guard(fn) {
  return async (...args) => {
    try {
      await fn(...args)
    } catch (e) {
      await showError(e.message)
    }
  }
}

export function pickOne(status, name, current, pick, localName = '本地散步') {
  picker.open({
    title: '选择模型 · ' + name,
    current,
    models: status.models,
    profiles: status.profiles,
    localName,
    owner: true,
    pick: guard(pick),
  })
}

export function openNew(status, match, onCreate) {
  const modal = $('new-modal')
  const keys = Object.keys(status.models)
  const seats = match.config.seats.slice()
  const initial = keys.find((k) => k.endsWith('workbuddy_4080:kimi-k3.2-flash')) || keys[0] || 'local'
  const draft = { ...Object.fromEntries(names.map((n) => [n, initial])), ...match.config.models }
  const count = $('count')
  count.replaceChildren(...names.slice(1).map((_, i) => new Option(String(i + 2), String(i + 2))))
  $('nm-seed').value = match.seed
  $('setup-error').hidden = true
  $('setup-error').textContent = ''
  const modelCount = $('model-count')
  const scenario = $('scenario')
  scenario.value = 'campus'
  scenario.onchange = render
  const assigned = () => [...new Set(seats.map((s) => draft[s]).filter((k) => k !== 'local'))]
  modelCount.onchange = () => {
    clearLineupUndo()
    const pool = [
      ...new Set([...assigned().filter((k) => Object.hasOwn(status.models, k)), initial, ...keys]),
    ].slice(0, Number(modelCount.value))
    const order = [...seats, ...names.filter((n) => !seats.includes(n))]
    order.forEach((seat, i) => (draft[seat] = pool.length ? pool[i % pool.length] : 'local'))
    render()
  }
  function render() {
    count.value = seats.length
    modelCount.replaceChildren(
      new Option('0 · 本地散步', '0'),
      ...keys.slice(0, seats.length).map((_, i) => new Option(String(i + 1), String(i + 1)))
    )
    modelCount.value = assigned().length
    $('residents').replaceChildren(
      ...(scenario.value === 'campus' ? campusCast : cast).map(([name, style]) => {
        const b = document.createElement('button')
        b.textContent = name
        b.title = style
        b.setAttribute('aria-pressed', seats.includes(name))
        b.onclick = () => {
          clearLineupUndo()
          const i = seats.indexOf(name)
          if (i >= 0) seats.splice(i, 1)
          else seats.push(name)
          render()
        }
        return b
      })
    )
    $('choices').innerHTML = lineupRows(seats, draft, status, colors)
    for (const b of $('choices').children) {
      const seat = b.dataset.pickSeat
      if (draft[seat] === 'local') b.querySelector('strong').textContent = '本地散步'
      b.onclick = () =>
        openLineupPicker({
          picker,
          seat,
          seats,
          draft,
          status,
          render,
          title: '选择模型 · ' + seat,
          localName: '本地散步',
        })
    }
    const paid = seats.filter((s) => draft[s] !== 'local').length
    $('estimate').textContent =
      (seats.includes('云姐') ? (scenario.value === 'campus' ? '银杏音乐会' : '风铃晚会') : '自由生活') +
      ' · ' +
      seats.length +
      ' 人 · ' +
      assigned().length +
      ' 个模型 · 预计 ' +
      paid * rounds +
      ' 次请求'
    validateLineup(draft, status)
    if (seats.length < 2) {
      $('setup-error').hidden = false
      $('setup-error').dataset.validation = ''
      $('setup-error').textContent = '至少选择 2 位居民'
      $('launch').disabled = true
    }
  }
  count.onchange = () => {
    clearLineupUndo()
    const size = Number(count.value)
    const previous = seats.map((s) => draft[s])
    seats.push(...names.filter((s) => !seats.includes(s)))
    seats.length = size
    if (previous.length) seats.forEach((name, i) => (draft[name] = previous[i % previous.length]))
    render()
  }
  $('shuffle').onclick = () => {
    clearLineupUndo()
    const previous = seats.map((s) => draft[s])
    const pool = names.slice()
    const size = Math.max(2, seats.length)
    seats.length = 0
    while (seats.length < size) seats.push(...pool.splice(Math.floor(Math.random() * pool.length), 1))
    seats.forEach((name, i) => (draft[name] = previous[i] || initial))
    render()
  }
  const close = () => {
    modal.hidden = true
    $('new').focus()
  }
  $('cancel').onclick = modal.querySelector('.ar-modal-close').onclick = close
  modal.onclick = (e) => {
    if (e.target === modal) close()
  }
  $('nm-seed').oninput = render
  $('launch').onclick = async () => {
    if (!validateLineup(draft, status) || seats.length < 2) return
    $('launch').disabled = true
    try {
      await onCreate({
        scene: scenario.value,
        seed: $('nm-seed').valueAsNumber,
        models: Object.fromEntries(seats.map((name) => [name, draft[name]])),
      })
      close()
    } catch (e) {
      $('setup-error').textContent = e.message
      $('setup-error').hidden = false
      $('launch').disabled = false
    }
  }
  clearLineupUndo()
  render()
  modal.hidden = false
  count.focus()
}

export function timeline(length, start, seek, back) {
  let cursor = start,
    rate = 1,
    timer
  $('timeline').hidden = false
  $('seek').max = length
  function go(index) {
    cursor = Math.max(0, Math.min(index, length))
    $('offset').textContent = cursor + ' / ' + length
    $('seek').value = cursor
    $('previous').disabled = cursor === 0
    $('next').disabled = cursor === length
    if (cursor === length) stop()
    seek(cursor)
  }
  function stop() {
    clearInterval(timer)
    timer = null
    $('playback').textContent = '播放'
  }
  function play() {
    if (cursor === length) go(0)
    $('playback').textContent = '暂停'
    timer = setInterval(() => go(cursor + 1), 3000 / rate)
  }
  $('back').onclick = back
  $('rate').onclick = () => {
    rate = rate === 4 ? 0.5 : rate * 2
    $('rate').textContent = rate + '×'
    if (timer) {
      stop()
      play()
    }
  }
  $('previous').onclick = () => {
    stop()
    go(cursor - 1)
  }
  $('next').onclick = () => {
    stop()
    go(cursor + 1)
  }
  $('seek').oninput = () => {
    stop()
    go(Number($('seek').value))
  }
  $('playback').onclick = () => (timer ? stop() : play())
  go(cursor)
  return $('playback').onclick
}
