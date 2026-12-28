import { avatarStyle } from '/shared/avatars.js'
import { english } from '/shared/locale.js'

const $ = id => document.getElementById(id)
export function createRecipientPicker(table, onSelect, onOpen) {
  const form = $('table-note'), input = $('note-text'), to = $('note-to')
  const people = $('note-people')
  function togglePeople(open) {
    people.hidden = !open
    to.setAttribute('aria-expanded', String(open))
    if (open) onOpen?.()
  }
  function choose(side) {
    to.value = side
    const item = [...people.children].find(b => b.value === side)
    if (!item) return
    to.replaceChildren(...[...item.children].map(el => el.cloneNode(true)))
    to.title = item.textContent
    for (const b of people.children) b.setAttribute('aria-pressed', String(b === item))
  }
  to.onclick = () => togglePeople(people.hidden)
  input.oninput = e => {
    if (e.isComposing) return
    const pos = input.selectionStart
    if (/[@＠]/.test(input.value.charAt(pos - 1))) {
      input.setRangeText('', pos - 1, pos, 'end')
      togglePeople(true)
    } else togglePeople(false)
  }
  form.addEventListener('keydown', e => {
    if (people.hidden || e.isComposing) return
    const items = [...people.children]
    const i = items.indexOf(e.target)
    if (e.key === 'Escape') {
      togglePeople(false)
      input.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const step = e.key === 'ArrowDown' ? 1 : -1
      items[i < 0 ? (step > 0 ? 1 : items.length - 1) : (i + step + items.length) % items.length]?.focus()
    } else if (e.key !== 'Enter' || e.target !== input) return
    e.preventDefault()
  })
  document.addEventListener('pointerdown', e => {
    if (!people.contains(e.target) && !to.contains(e.target)) togglePeople(false)
  })
  function populate(options, nick) {
    people.replaceChildren()
    for (const side of ['', ...options]) {
      const button = document.createElement('button')
      button.type = 'button'
      button.value = side
      const face = document.createElement('span')
      face.setAttribute('aria-hidden', 'true')
      if (side) {
        const p = table.player(side)
        face.style.cssText = avatarStyle(p.avatar || p.id)
      } else face.textContent = '@'
      const label = document.createElement('span')
      label.textContent = side ? nick[side] : english ? 'Everyone' : '全桌'
      button.append(face, label)
      button.onclick = () => {
        togglePeople(false)
        choose(side)
        onSelect?.(side)
        input.focus()
      }
      people.append(button)
    }
  }
  return { populate, choose, togglePeople }
}
