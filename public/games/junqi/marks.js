import { english, t } from '/shared/locale.js'

const ranks = ['司令', '军长', '师长', '旅长', '团长', '营长', '连长', '排长', '工兵', '炸弹', '地雷', '旗']
const initials = ['C', 'G', 'D', 'B', 'R', 'N', 'Co', 'P', 'E', 'X', 'M', 'F']
const full = r => t(r === '旗' ? '军旗' : r)
const $ = id => document.getElementById(id)

export function markLabel(mark) {
  return (mark.inferred ? t('战果推断') : t('疑似')) + ' ' + mark.ranks.map(full).join(' / ')
}

export function markText(mark) {
  if (english) return mark.ranks.map(r => initials[ranks.indexOf(r)]).join('')
  if (mark.ranks.length === 1) return full(mark.ranks[0])
  return mark.ranks.map(r => r === '地雷' ? '雷' : r[0]).join('')
}

export function createMarkEditor(save) {
  const dialog = $('mark-editor')
  const grid = $('mark-options')
  const apply = $('mark-save')
  const clear = $('mark-clear')
  let target, game, picked, cell

  function position() {
    if (!dialog.open) return
    const { left, top, right, bottom } = cell.getBoundingClientRect()
    const w = dialog.offsetWidth, h = dialog.offsetHeight
    const x = right + 14 + w < innerWidth ? right + 12 : left - 14 > w ? left - w - 12 : (innerWidth - w) / 2
    const y = x >= right || x + w <= left ? (top + bottom - h) / 2 :
      top > innerHeight - bottom ? top - h - 10 : bottom + 10
    dialog.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px'
    dialog.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px'
  }
  function refresh() {
    for (const option of grid.children) {
      const on = picked.includes(option.dataset.guess)
      option.setAttribute('aria-pressed', on)
      option.disabled = !on && picked.length >= 3
    }
    apply.disabled = !picked.length
    $('mark-count').textContent = picked.length + ' / 3'
  }
  for (const r of ranks) {
    const option = document.createElement('button')
    option.dataset.guess = r
    option.textContent = full(r)
    option.onclick = () => {
      picked = picked.includes(r) ? picked.filter(k => k !== r) : [...picked, r]
      refresh()
    }
    grid.append(option)
  }
  function submit(values) {
    dialog.close()
    save({ piece: target, ranks: values, markGame: game })
  }
  apply.onclick = () => submit(picked)
  clear.onclick = () => submit([])
  $('mark-close').onclick = () => dialog.close()
  dialog.onclick = e => {
    if (e.target !== dialog) return
    const box = dialog.getBoundingClientRect()
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) dialog.close()
  }
  dialog.onclose = () => cell?.classList.remove('editing-mark')
  window.addEventListener('resize', position)

  // A room poll may move the target while the player is choosing a rank.
  function sync(state, currentGame) {
    if (!dialog.open) return
    const next = game === currentGame && document.querySelector('.cell[data-token="' + target + '"]')
    cell?.classList.remove('editing-mark')
    if (!next) return dialog.close()
    cell = next
    cell.classList.add('editing-mark')
    const i = Number(cell.dataset.index)
    const hint = state.markHints[i]
    clear.disabled = !state.marks[i]
    const losses = hint?.losses.length ? t('击败我方') + ' ' + hint.losses.map(full).join('、') : ''
    const clue = hint?.possible.length && hint.possible.length <= 3
      ? t('可能是') + ' ' + hint.possible.map(full).join(' / ') : ''
    $('mark-evidence').textContent = [losses, clue].filter(Boolean).join(' · ')
    position()
  }
  function open(state, currentGame, piece, side) {
    if (dialog.open) return
    target = piece
    game = currentGame
    const source = document.querySelector('.cell[data-token="' + target + '"]')
    if (!source) return
    dialog.dataset.side = source.dataset.side
    $('mark-side').textContent = t(side)
    picked = state.marks[source.dataset.index]?.ranks || []
    refresh()
    dialog.showModal()
    sync(state, currentGame)
  }
  return { open, sync }
}
