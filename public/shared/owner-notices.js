import { confirmAction } from './dialog.js'
import { english } from './locale.js'
import { escHtml as esc } from './model-text.js'

const t = (zh, en) => english ? en : zh
const languages = { 'zh-Hans':'简体中文', 'zh-Hant':'繁體中文', en:'English' }
const styles = { sheet:t('底部弹窗','Sheet'), card:t('居中卡片','Card'), banner:t('顶部横幅','Banner') }
const images = { beta:t('公测插画','Beta artwork'), gamepad:t('手柄','Gamepad'), star:t('星芒','Star'), none:t('无','None') }
const frequencies = { once:t('仅一次','Once'), daily:t('每天一次','Daily'), launch:t('每次启动','Every launch') }
const audiences = { all:t('全部用户','Everyone'), new:t('注册未满 7 天','First 7 days'), version:t('指定版本','App version') }
const games = { mafia:t('狼人杀','Werewolf'), junqi:t('四国军棋','Four Flags'), tank:t('钢铁防线','Tank Arena'), tetris:t('俄罗斯方块','Tetris Arena') }
const labels = {
  'zh-Hans': { dismiss:'知道了', play:'开始体验', credits:'领取积分', game:'前往游戏' },
  'zh-Hant': { dismiss:'知道了', play:'開始體驗', credits:'領取積分', game:'前往遊戲' },
  en: { dismiss:'Got it', play:'Start playing', credits:'Claim credits', game:'Go to game' },
}
const localTime = seconds => {
  if (!seconds) return ''
  const date = new Date(seconds * 1000)
  return new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0,16)
}
function state(item) {
  if (!item.published) return t('草稿','Draft')
  const now = Date.now()/1000
  if (item.end && item.end <= now) return t('已过期','Expired')
  if (item.start > now) return t('待上线','Scheduled')
  return t('已发布','Live')
}

export function mountNotices(panel, api, data) {
  const find = selector => panel.querySelector(selector)
  async function save(operation, original, item) {
    if (panel.inert) return
    if (operation !== 'draft') {
      const removing = operation === 'withdraw'
      const title = removing ? t('撤回公告','Withdraw notice') : t('发布到 iOS','Publish to iOS')
      const message = removing ? original.copy['zh-Hans'].title :
        `${item.copy['zh-Hans'].title} · ${audiences[item.audience]} · ${frequencies[item.frequency]}`
      if (!await confirmAction({title, message, action:title, danger:removing}) || !panel.isConnected) return
    }
    panel.inert = true
    try {
      data = await api('notices/manage', {operation, id:original.id, revision:original.revision, item})
      list()
    } catch (e) {
      find('[role=alert]').textContent = e.message
    } finally { panel.inert = false }
  }

  function list() {
    panel.innerHTML = `<div class="nt-tools"><b>iOS · ${data.items.length}</b>
      <button type="button" class="nt-primary" data-create>＋ ${t('新建公告','New notice')}</button></div>
      <div role="alert" class="oc-red"></div>` +
      data.items.map((item, i) => `<article class="nt-row">
        <div><strong translate="no">${esc(item.copy['zh-Hans'].title)}</strong>
          <small>${state(item)} · ${styles[item.style]} · ${frequencies[item.frequency]} · ${audiences[item.audience]}</small>
          ${item.start || item.end ? `<small>${localTime(item.start).replace('T',' ') || '—'} → ${localTime(item.end).replace('T',' ') || '—'}</small>` : ''}</div>
        <div class="nt-counts">${[[t('展示','Shown'),item.shown],[t('已读','Read'),item.read],[t('点击','Clicks'),item.clicks]]
          .map(([label,n])=>`<span>${n}<small>${label}</small></span>`).join('')}</div>
        <div><button type="button" data-edit="${i}">${t('编辑','Edit')}</button>
          ${item.published ? `<button type="button" data-withdraw="${i}">${t('撤回','Withdraw')}</button>` : ''}</div>
      </article>`).join('')
    find('[data-create]').onclick = () => edit({style:'card',image:'beta',priority:10,copy:{}})
    for (const b of panel.querySelectorAll('[data-edit]')) b.onclick = () => edit(data.items[b.dataset.edit])
    for (const b of panel.querySelectorAll('[data-withdraw]')) b.onclick = () => save('withdraw',data.items[b.dataset.withdraw])
  }

  function edit(original) {
    const select = (key, label, options) => `<label>${label}<select name="${key}">${Object.entries(options)
      .map(([k,v])=>`<option value="${k}" ${original[key] === k ? 'selected':''}>${v}</option>`).join('')}</select></label>`
    const input = (key, label, type='text', attrs='') => `<label>${label}<input name="${key}" type="${type}"
      value="${esc(type==='datetime-local' ? localTime(original[key]) : original[key])}" ${attrs}></label>`
    panel.innerHTML = `<form class="nt-edit">
      <div class="nt-fields">
        <div class="nt-langs">${Object.entries(languages).map(([k,v]) =>
          `<button type="button" data-lang="${k}">${v}</button>`).join('')}</div>
        ${Object.keys(languages).map(k=>`<div class="nt-copy" data-copy="${k}" translate="no">
          <label>${t('标题','Title')}<input name="title-${k}" maxlength="64" value="${esc(original.copy[k]?.title)}"></label>
          <label>${t('正文','Body')}<textarea name="body-${k}" rows="5" maxlength="500">${esc(original.copy[k]?.body)}</textarea></label>
        </div>`).join('')}
        <div class="nt-pairs">
          ${select('style',t('展示样式','Style'),styles)}${select('image',t('配图','Artwork'),images)}
          ${select('frequency',t('展示频率','Frequency'),frequencies)}
          ${input('priority',t('优先级（数字越大越优先）','Priority (higher first)'),'number','required min="0" max="999"')}
          ${select('action',t('操作按钮','Action'),labels[english?'en':'zh-Hans'])}
          ${select('game',t('游戏','Game'),games)}
          ${select('audience',t('投放范围','Audience'),audiences)}
          ${input('version',t('版本号','Version'),'text','placeholder="1.0"')}
          ${input('build',t('构建号','Build'),'text','placeholder="35"')}
        </div>
        <div class="nt-pairs">${input('start',t('上线时间（本地）','Start (local)'),'datetime-local')}
          ${input('end',t('下线时间（本地）','End (local)'),'datetime-local')}</div>
      </div>
      <aside><small>${t('iOS 预览','iOS preview')}</small><div class="nt-sample" translate="no"></div></aside>
      <div class="nt-save"><span role="alert" class="oc-red"></span>
        <button type="button" data-back>${t('取消','Cancel')}</button>
        ${!original.published ? `<button type="button" data-draft>${t('保存草稿','Save draft')}</button>` : ''}
        <button class="nt-primary" type="button" data-publish>${t('发布','Publish')}</button></div>
    </form>`
    panel.scrollTop = 0
    const form = find('.nt-edit'), sample = find('.nt-sample')
    const field = name => form.elements.namedItem(name)
    const value = name => field(name).value.trim()
    let lang = 'zh-Hans'
    function preview() {
      const image = value('image')
      sample.dataset.style = value('style')
      const art = image === 'beta' ? '<img alt="" src="/game-previews/notice-beta.webp">' :
        image === 'none' ? '' : `<i>${image==='star'?'✦':'<svg viewBox="0 0 60 34" width="54" fill="none" stroke="currentColor" stroke-width="3"><path d="M14 4Q7 4 5 14L2 26Q4 36 13 28L20 22H40L47 28Q56 36 58 26L55 14Q53 4 46 4ZM16 9V19M11 14H21M41 15h3M46 11h3"/></svg>'}</i>`
      sample.innerHTML = `${art}<div><strong>${esc(value('title-'+lang) || value('title-zh-Hans'))}</strong>
        <p>${esc(value('body-'+lang) || value('body-zh-Hans'))}</p></div>
        <b>${labels[lang][value('action')]}</b>`
      field('game').parentElement.hidden = value('action') !== 'game'
      for (const k of ['version','build']) field(k).parentElement.hidden = value('audience') !== 'version'
    }
    function language(k) {
      lang = k
      for (const el of form.querySelectorAll('[data-copy]')) el.hidden = el.dataset.copy !== k
      for (const b of form.querySelectorAll('[data-lang]')) b.setAttribute('aria-pressed', b.dataset.lang === k)
      preview()
    }
    function submit(operation) {
      if (!form.reportValidity()) return
      const copy = {}
      for (const k of Object.keys(languages)) {
        const title = value('title-'+k), body = value('body-'+k)
        if (!title && !body && k !== 'zh-Hans') continue
        if (!title || !body) {
          language(k)
          field((title?'body-':'title-')+k).focus()
          find('[role=alert]').textContent = t('请补全标题和正文','Enter both title and body')
          return
        }
        copy[k] = {title,body}
      }
      const item = {copy, priority:Number(value('priority'))}
      for (const k of ['style','image','action','game','frequency','audience','version','build']) item[k] = value(k)
      for (const k of ['start','end']) item[k] = value(k) ? Math.floor(Date.parse(value(k))/1000) : 0
      save(operation,original,item)
    }
    form.onsubmit = e => { e.stopPropagation(); e.preventDefault() }
    form.oninput = preview
    for (const b of form.querySelectorAll('[data-lang]')) b.onclick = () => language(b.dataset.lang)
    find('[data-back]').onclick = list
    if (!original.published) find('[data-draft]').onclick = () => submit('draft')
    find('[data-publish]').onclick = () => submit('publish')
    language(lang)
  }
  list()
}
