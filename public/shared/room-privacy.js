import { english } from './locale.js'
import { bindDialogKeys } from './dialog.js'

const tr = (zh, en) => english ? en : zh

export function privacyLabel(info) {
  if (!info.allowed) return tr('查看第三方 AI 授权', 'Review third-party AI access')
  if (info.waiting) return tr(`等待 ${info.waiting} 人授权`, `Waiting for ${info.waiting} to agree`)
  return tr('管理第三方 AI 授权', 'Manage third-party AI access')
}

export function reviewPrivacy(info) {
  const dialog = document.createElement('dialog')
  dialog.className = 'room-members ai-disclosure'
  dialog.setAttribute('aria-labelledby', 'ai-disclosure-title')
  dialog.innerHTML = `<header><strong id="ai-disclosure-title">${tr('第三方 AI 授权', 'Third-party AI access')}</strong></header>
    <div class="members-scroll">
      <strong translate="no"></strong>
      <p>${tr('为了让 AI 决策和回复，游戏厅会向上述服务及其接入的模型提供商发送你的房间昵称、席位、局面、行动，以及该 AI 可见的发言（含阵营交流和赛后讨论）。',
        'To make moves and reply, these services and their model providers receive your room nickname, seat, game state, moves and messages visible to the AI, including team chat and post-game discussion.')}</p>
      <p>${tr('不会发送登录凭证、账号邮箱或举报材料。请勿在发言中透露隐私。',
        'We exclude login credentials, account email and reports. Keep personal details out of chat.')}</p>
      <p>${tr('授权仅适用于本房间及上述服务，包含再来一局。所有玩家同意后才能使用在线 AI。可在房间成员中撤回，撤回会停止后续发送，已发出的请求无法收回。',
        'Permission covers this room and these services, including rematches. Everyone must agree to use online AI. Withdraw in Room members to stop future requests. Requests already sent cannot be recalled.')}</p>
      <a href="/ios/privacy" target="_blank" rel="noopener">${tr('隐私政策','Privacy policy')}</a>
    </div>
    <div class="ai-choices">
      <button autofocus data-cancel>${info.allowed ? tr('取消','Cancel') : tr('暂不同意','Decline')}</button>
      <button data-accept data-decision="${info.allowed ? 'remove' : 'allow'}">${info.allowed ? tr('撤回授权','Withdraw') : tr('同意并授权','Allow sharing')}</button>
    </div>`
  dialog.querySelector('[translate=no]').textContent = info.providers.join(' · ')
  return new Promise(resolve => {
    const cancel = () => dialog.close()
    bindDialogKeys(dialog, cancel)
    dialog.querySelector('[data-cancel]').onclick = cancel
    dialog.querySelector('[data-accept]').onclick = () => dialog.close('confirm')
    dialog.onclose = () => {
      dialog.remove()
      resolve(dialog.returnValue === 'confirm')
    }
    document.body.append(dialog)
    dialog.showModal()
  })
}
