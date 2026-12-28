import { createRecipientPicker } from './recipient.js'
import { english } from '/shared/locale.js'

const $ = id => document.getElementById(id)
const faces = { laugh:'😄', cackle:'😂', smug:'😏', doubt:'🤨', startle:'😮', cry:'😭', fury:'😤', sweat:'😅',
  wink:'😉', fierce:'😠', sigh:'😮‍💨', pout:'🥺', squeeze:'😣', grit:'😬', star:'🤩', blank:'😶', bashful:'🫣', dizzy:'😵', love:'😍' }

export const messageKey = row => row.id || row.turn + ':' + row.seat

// Chat POSTs never apply a board snapshot or join the move/animation queue.
export function createChat(table, chatNames, expressions, notice, showChat) {
  const form = $('table-note'), input = $('note-text'), to = $('note-to')
  const menu = $('note-faces'), ref = $('note-ref'), submit = $('note-send')
  let quote, piece, match, choices, sending = false, moving = false

  const { choose, togglePeople, populate } = createRecipientPicker(table, () => {
    reset()
    sync(table.data)
  }, () => {
    menu.hidden = true
    $('note-face').setAttribute('aria-expanded', 'false')
  })
  function reset() {
    togglePeople(false)
    quote = piece = null
    ref.hidden = true
    menu.hidden = true
    $('note-face').setAttribute('aria-expanded', 'false')
  }
  function clear() {
    reset()
    input.value = ''
    choose('')
  }
  function sync(r) {
    const legacy = r.canChat === undefined
    const turn = !!(r.prompt?.legal && r.prompt.limit && !r.paused)
    form.hidden = legacy ? !turn : !r.canChat
    $('mark-quote').hidden = !r.canChat
    if (match !== r.markGame) {
      match = r.markGame
      clear()
      choices = null
    }
    if (form.hidden) return
    form.classList.toggle('live', !!r.canChat)
    submit.hidden = $('note-face').hidden = legacy
    input.placeholder = turn && !piece && !quote
      ? english ? 'Send or play a move' : '发送或随落子发言'
      : english ? 'Public chat' : '公开聊天'
    const nick = chatNames()
    const options = Object.keys(nick).filter(s => s !== r.me && r.state.players[s].alive)
    const key = options.map(s => s + nick[s]).join('|')
    if (choices === key) return
    choices = key
    const selected = to.value
    populate(options, nick)
    if (selected && !options.includes(selected)) reset()
    choose(options.includes(selected) ? selected : '')
  }
  function address(side, row, token) {
    if (!table.data?.canChat || side === table.data.me || !table.data.state.players[side]?.alive) return false
    reset()
    choose(side)
    if (row || token) {
      quote = row && messageKey(row)
      piece = token
      ref.textContent = (row ? '↪ ' + (row.quip || expressions[row.expression]) : english ? '◇ Hidden piece' : '◇ 这枚暗子') + '  ×'
      ref.hidden = false
      input.placeholder = english ? 'Public reply' : '公开回复'
    }
    showChat()
    input.focus()
    return true
  }
  $('mark-quote').onclick = () => {
    const token = document.querySelector('.cell.editing-mark')?.dataset.token
    $('mark-editor').close()
    if (token) address(token[0], null, token)
  }
  ref.onclick = () => { reset(); sync(table.data) }
  function lock() {
    for (const el of form.elements) el.disabled = moving || sending
  }
  async function send(expression = '') {
    if (sending || moving || !table.data?.canChat) return
    const text = input.value.trim()
    if (!text && !expression) return input.focus()
    const game = match
    sending = true
    lock()
    menu.hidden = true
    $('note-face').setAttribute('aria-expanded', 'false')
    try {
      await table.query('junqi_chat', { markGame: game, text, expression, quote, piece, to: to.value })
      if (match === game) {
        clear()
        showChat()
      }
    } catch (error) {
      notice(error.message)
    } finally {
      sending = false
      lock()
    }
  }
  form.onsubmit = e => { e.preventDefault(); send() }
  $('note-face').onclick = () => {
    togglePeople(false)
    menu.hidden = !menu.hidden
    $('note-face').setAttribute('aria-expanded', String(!menu.hidden))
  }
  for (const [name, symbol] of Object.entries(faces)) {
    const button = document.createElement('button')
    button.type = 'button'
    button.title = expressions[name]
    button.textContent = symbol
    button.onclick = () => send(name)
    menu.append(button)
  }
  document.addEventListener('pointerdown', e => {
    if (!form.contains(e.target)) {
      menu.hidden = true
      $('note-face').setAttribute('aria-expanded', 'false')
    }
  })
  return {
    sync, address,
    takeMove() {
      if (form.hidden || sending || quote || piece || !input.value.trim()) return ''
      moving = true
      lock()
      return (to.value ? '@' + to.value + ' ' : '') + input.value.trim()
    },
    finishMove(success) {
      if (!moving) return
      if (success) clear()
      moving = false
      lock()
    },
  }
}
