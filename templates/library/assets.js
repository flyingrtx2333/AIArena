'use strict'
const $ = (selector) => document.querySelector(selector)
const pop = $('#pop'),
  inner = $('#inner')
const esc = (s) =>
  String(s ?? '').replace(
    /[<>&"']/g,
    (v) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[v],
  )
const unique = (values) => [...new Set(values.filter(Boolean))]
const bytes = (n) =>
  n < 1e6
    ? Math.ceil(n / 1000) + ' KB'
    : n < 1e9
      ? (n / 1e6).toFixed(1) + ' MB'
      : (n / 1e9).toFixed(2) + ' GB'
const isModel = (x) => x.ext === 'glb' || !!x.viewer
const isImage = (x) => /^(avif|png|svg|jpe?g|webp|gif)$/.test(x.ext)
const file = (x) => 'file?id=' + x.id + '&version=' + x.version
const options = (values, title = '') =>
  (title ? '<option value="">' + title + '</option>' : '') +
  values.map((v) => '<option>' + esc(v) + '</option>').join('')
const games = (x) => unique([...(x.games || []), ...(x.uses || '').split(/[,，、]/).map((s) => s.trim())])
let items = [],
  types = [],
  kind = '',
  root = '',
  limit = 60,
  timer,
  serial = 0
if (self !== top) document.body.classList.add('embed')
else $('footer a').hidden = true

function notify(s) {
  clearTimeout(timer)
  $('#notice').textContent = s
  timer = setTimeout(() => ($('#notice').textContent = ''), 4200)
}
function fail(e) {
  if (pop.open) $('#error').textContent = e.message
  else notify(e.message)
}
async function api(route, data, upload = false) {
  const res = await fetch(
    route,
    data === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': upload ? 'application/octet-stream' : 'application/json' },
          body: upload ? data : JSON.stringify(data),
        },
  )
  const row = await res.json().catch(() => null)
  if (!res.ok || !row)
    throw Error(row?.error || (res.status === 413 ? '服务器上传限制，请使用收件箱' : '素材请求失败'))
  return row
}
async function copy(s) {
  try {
    await navigator.clipboard.writeText(s)
    notify('已复制')
  } catch {
    prompt('复制路径', s)
  }
}
function copyInDialog(s, button) {
  navigator.clipboard
    .writeText(s)
    .then(() => {
      button.textContent = '已复制'
    })
    .catch(() => prompt('复制路径', s))
}
function tile(x) {
  const label =
    x.preview || isImage(x)
      ? '<img alt="" loading="lazy" src="' + file(x) + '&preview=1">'
      : '<span class="symbol">' + (x.kind === '音频' ? '♫' : x.kind === '视频' ? '▷' : '◇') + '</span>'
  const badge = isModel(x) ? (x.clips?.length ? '▷ ' + x.clips.length + ' 动作' : '◇ 3D') : ''
  return (
    '<button class="tile" data-id="' +
    x.id +
    '" title="' +
    esc(x.name) +
    '"><span class="pic ' +
    (x.collection === '中世纪' ? 'pack' : '') +
    '">' +
    label +
    (badge ? '<span class="tag">' + badge + '</span>' : '') +
    '</span><span class="title"><strong>' +
    esc(x.name) +
    '</strong><small>' +
    esc(x.ext.toUpperCase()) +
    '</small></span>' +
    '<span class="meta"><span>' +
    esc(games(x).join(' · ') || x.author || x.collection) +
    '</span><span class="' +
    (x.license.startsWith('CC BY') ? 'by' : '') +
    '">' +
    esc(x.license.startsWith('CC BY') ? '需署名' : x.license.startsWith('CC0') ? 'CC0' : bytes(x.size)) +
    '</span></span></button>'
  )
}
function draw(append = false) {
  const words = $('#search').value.trim().toLowerCase().split(/\s+/)
  const filtered = items.filter(
    (x) =>
      ['collection', 'license'].every((k) => !$('#' + k).value || x[k] === $('#' + k).value) &&
      (!$('#game').value || games(x).includes($('#game').value)) &&
      ($('#models').ariaPressed !== 'true' || isModel(x)) &&
      words.every((w) => x.search.includes(w)),
  )
  const matches = filtered.filter((x) => !kind || x.kind === kind)
  const nav = $('nav'),
    scroll = nav.scrollLeft
  nav.innerHTML = ['', ...types]
    .filter((k) => !k || k === kind || items.some((x) => k === x.kind))
    .map(
      (k) =>
        '<button data-kind="' +
        esc(k) +
        '" aria-pressed="' +
        (kind === k) +
        '">' +
        (k || '全部') +
        '<small>' +
        filtered.filter((x) => !k || x.kind === k).length +
        '</small></button>',
    )
    .join('')
  nav.scrollLeft = scroll
  const start = append ? limit : 0
  limit = append ? limit + 60 : 60
  if (!append) $('.grid').replaceChildren()
  $('.grid').insertAdjacentHTML('beforeend', matches.slice(start, limit).map(tile).join(''))
  $('#more').hidden = matches.length <= limit
  $('#empty').hidden = !!matches.length
  $('#reset').hidden = !(
    kind ||
    $('#search').value ||
    $('#models').ariaPressed === 'true' ||
    [...document.querySelectorAll('.filters select')].some((s) => s.value)
  )
  $('#count').textContent = matches.length + ' 项'
}
async function refresh() {
  const data = await api('catalog')
  items = data.items
  types = data.types
  root = data.root
  const local = (x) => x.editable || x.collection === '收件箱'
  items.sort(
    (a, b) => Number(local(b)) - Number(local(a)) || (local(a) ? b.created.localeCompare(a.created) : 0),
  )
  for (const x of items)
    x.search = [
      x.name,
      x.id,
      x.filename,
      x.kind,
      x.collection,
      x.location,
      x.author,
      x.tags,
      x.ext,
      x.notes,
      x.license,
      ...games(x),
      ...(x.clips || []),
      x.ue ? 'UE5' : '',
    ]
      .join(' ')
      .toLowerCase()
  for (const [id, label, values] of [
    ['collection', '全部来源', items.map((x) => x.collection)],
    ['game', '全部游戏', items.flatMap(games)],
    ['license', '全部许可', items.map((x) => x.license)],
  ]) {
    const sel = $('#' + id),
      prev = sel.value
    sel.innerHTML = options(unique(values), label)
    if (values.includes(prev)) sel.value = prev
  }
  $('#root').textContent = root
  draw()
}
function modal(html, wide = false) {
  serial++
  pop.classList.toggle('wide', wide)
  inner.innerHTML = html
  $('#error').textContent = ''
  if (!pop.open) pop.showModal()
  pop.scrollTop = 0
}
function showDetail(id, version) {
  const seq = ++serial
  api('detail?id=' + id + (version ? '&version=' + version : ''))
    .then((x) => {
      if (seq !== serial) return
      const url = file(x),
        view = 'viewer.html?id=' + id + '&version=' + x.version
      const movie = /^(mp4|mov|webm)$/.test(x.ext),
        sound = /^(aac|flac|m4a|mp3|ogg|wav)$/.test(x.ext)
      const preview = isModel(x)
        ? '<iframe title="3D 预览" src="' + view + '"></iframe>'
        : movie
          ? '<video controls preload="metadata" src="' + url + '"></video>'
          : sound
            ? '<audio controls src="' + url + '"></audio>'
            : x.preview || isImage(x)
              ? '<img alt="" src="' + url + '&preview=1">'
              : '<span class="symbol">' + esc(x.ext.toUpperCase()) + '</span>'
      const kv = (label, val) => (val ? '<dt>' + label + '</dt><dd>' + esc(val) + '</dd>' : '')
      const link = (label, href) =>
        href && /^https?:\/\//i.test(href)
          ? '<a href="' + esc(href) + '" target="_blank" rel="noreferrer">' + label + ' ↗</a>'
          : ''
      modal(
        '<div class="split"><div class="hero ' +
          (x.collection === '中世纪' && !isModel(x) ? 'light' : '') +
          '">' +
          preview +
          '</div><div class="info"><h2>' +
          esc(x.name) +
          '</h2>' +
          '<div class="sub">' +
          esc([x.kind, x.ext.toUpperCase(), bytes(x.size), 'v' + x.version].join('　·　')) +
          '</div>' +
          '<div class="actions"><a class="btn primary" href="' +
          url +
          '&download=1">下载原件</a><button id="path">复制路径</button><button id="edit">编辑</button>' +
          (x.files?.length
            ? '<a class="btn" href="bundle?id=' + x.id + '&version=' + x.version + '">整组下载</a>'
            : '') +
          (isModel(x)
            ? '<a class="btn" href="' + view + '" target="_blank" rel="noopener">全屏预览 ↗</a>'
            : '') +
          (x.editable && x.versions[0].ver === x.version ? '<button id="replace">新版本</button>' : '') +
          '</div><dl>' +
          kv('来源', x.collection) +
          kv('作者', x.author) +
          kv('许可', x.license) +
          kv('游戏', games(x).join('、')) +
          kv('标签', x.tags) +
          kv('原路径', x.location) +
          kv('三角面', x.triangles?.toLocaleString()) +
          kv('UE5', x.ue ? '已导入' + (x.ue.AnimSequence ? ' · ' + x.ue.AnimSequence + ' 段动画' : '') : '') +
          '</dl>' +
          '<p>' +
          link('来源页', x.source) +
          '　' +
          link('许可说明', x.license_url) +
          '</p><p>' +
          esc(x.notes) +
          '</p><p>' +
          esc(x.credit) +
          '</p>' +
          (x.clips?.length
            ? '<details><summary>动作 · ' +
              x.clips.length +
              '</summary><p>' +
              esc(x.clips.join(' · ')) +
              '</p></details>'
            : '') +
          (x.files?.length
            ? '<details><summary>配套文件 · ' +
              x.files.length +
              '</summary>' +
              x.files
                .map(
                  (f, i) =>
                    '<a href="' + url + '&part=' + i + '&download=1">' + esc(f.split('/').pop()) + '</a>',
                )
                .join('') +
              '</details>'
            : '') +
          '<details><summary>文件与版本 · ' +
          x.versions.length +
          '</summary><code>' +
          esc(x.filename) +
          '</code><code>' +
          esc(root + '/' + x.path) +
          '</code><code>SHA-256 ' +
          esc(x.hash) +
          '</code>' +
          x.versions
            .map(
              (v) =>
                '<a href="#" data-version="' + v.ver + '">v' + v.ver + ' · ' + esc(v.created) + ' UTC</a>',
            )
            .join('') +
          '</details></div></div>',
        true,
      )
      $('#path').onclick = (e) => copyInDialog(root + '/' + x.path, e.target)
      $('#edit').onclick = () => edit(x)
      if ($('#replace')) $('#replace').onclick = () => importForm(x)
      for (const a of inner.querySelectorAll('[data-version]'))
        a.onclick = (e) => {
          e.preventDefault()
          showDetail(id, a.dataset.version)
        }
    })
    .catch(fail)
}
function edit(x) {
  const input = (label, k, max = 160) =>
    '<label>' +
    label +
    '<input name="' +
    k +
    '" maxlength="' +
    max +
    '" value="' +
    esc(x[k]) +
    '" ' +
    (k === 'name' ? 'required' : '') +
    '></label>'
  modal(
    '<form><h2>编辑素材</h2>' +
      input('名称', 'name') +
      '<div class="pair"><label>分类<select name="kind">' +
      options(types) +
      '</select></label>' +
      input('作者', 'author') +
      '</div>' +
      input('标签', 'tags', 320) +
      input('关联游戏（用逗号分隔）', 'uses', 500) +
      input('来源网址', 'source', 1000) +
      input('许可', 'license', 120) +
      '<label>备注<textarea rows="3" name="notes" maxlength="2000">' +
      esc(x.notes) +
      '</textarea></label>' +
      '<div class="actions"><button type="button" id="back">取消</button><button class="primary">保存</button></div></form>',
  )
  const form = inner.querySelector('form')
  form.elements.kind.value = x.kind
  $('#back').onclick = () => showDetail(x.id, x.version)
  form.onsubmit = async (e) => {
    e.preventDefault()
    try {
      await api('edit', { id: x.id, ...Object.fromEntries(new FormData(form)) })
      await refresh()
      showDetail(x.id, x.version)
    } catch (e) {
      fail(e)
    }
  }
}
async function scan() {
  const b = $('#scan')
  b.disabled = true
  notify('正在扫描…')
  try {
    const r = await api('scan', {})
    await refresh()
    notify('新增 ' + (r.added || 0) + ' 项，更新 ' + (r.updated || 0) + ' 项')
  } catch (e) {
    fail(e)
  } finally {
    b.disabled = false
  }
}
function importForm(x) {
  modal(
    '<form><h2>' +
      (x ? '上传新版本' : '导入素材') +
      '</h2><label class="drop"><span>选取文件或拖放到这里</span><input type="file" hidden ' +
      (x ? 'accept=".' + esc(x.ext) + '"' : 'multiple') +
      '></label>' +
      (x
        ? '<p>' + esc(x.name) + ' · ' + esc(x.ext.toUpperCase()) + '</p>'
        : '<label>或从公开链接导入<input type="url" placeholder="https://" name="url"></label><p class="sub">支持允许跨域读取的 HTTPS 文件。大文件或整批资源可放入收件箱，再点扫描。</p><div class="actions"><button id="inbox" type="button">复制收件箱路径</button><button type="button" id="run">扫描</button></div>') +
      '<div class="actions"><button class="primary">开始导入</button></div></form>',
  )
  const form = inner.querySelector('form'),
    drop = $('.drop'),
    fileInput = drop.querySelector('input')
  let files = []
  function choose(list) {
    files = Array.from(list)
    drop.querySelector('span').textContent =
      files.length > 1 ? files.length + ' 个文件' : files[0]?.name || '选取文件或拖放到这里'
  }
  fileInput.onchange = () => choose(fileInput.files)
  drop.ondragover = (e) => {
    e.preventDefault()
    drop.classList.add('hot')
  }
  drop.ondragleave = () => drop.classList.remove('hot')
  drop.ondrop = (e) => {
    e.preventDefault()
    drop.classList.remove('hot')
    choose(e.dataTransfer.files)
  }
  if (!x) {
    $('#inbox').onclick = (e) => copyInDialog(root + '/inbox', e.target)
    $('#run').onclick = () => {
      pop.close()
      scan()
    }
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    const b = form.querySelector('.primary')
    b.disabled = true
    $('#error').textContent = ''
    try {
      let source = ''
      if (!files.length && !x && form.elements.url.value) {
        const u = new URL(form.elements.url.value)
        if (u.protocol !== 'https:' || u.username || u.password) throw Error('请使用公开 HTTPS 文件地址')
        const res = await fetch(u, { credentials: 'omit', referrerPolicy: 'no-referrer' })
        if (!res.ok || Number(res.headers.get('Content-Length')) > 512 * 1024 ** 2)
          throw Error('无法下载，或文件大于 512 MB')
        files = [new File([await res.blob()], decodeURIComponent(u.pathname.split('/').pop()))]
        source = u.origin + u.pathname
      }
      if (!files.length || (x && files.length !== 1)) throw Error('请选择文件')
      let result,
        dup = 0,
        errors = []
      for (const [i, f] of files.entries()) {
        b.textContent = '导入中 ' + (i + 1) + ' / ' + files.length
        try {
          const params = new URLSearchParams({ name: f.name, source })
          if (x) {
            params.set('id', x.id)
            params.set('version', x.version)
          }
          result = await api('upload?' + params, f, true)
          if (result.status === 'duplicate') dup++
        } catch (e) {
          errors.push(f.name + ' · ' + e.message)
        }
      }
      await refresh()
      if (errors.length) throw Error(errors.slice(0, 3).join('，') + '（失败 ' + errors.length + ' 项）')
      if (files.length === 1) showDetail(result.id)
      else pop.close()
      notify('已导入 ' + (files.length - dup) + ' 项，重复 ' + dup + ' 项')
    } catch (e) {
      fail(e instanceof TypeError ? Error('读取失败，请下载到本机后导入') : e)
    } finally {
      b.disabled = false
      b.textContent = '开始导入'
    }
  }
}
$('nav').onclick = (e) => {
  const b = e.target.closest('button')
  if (b) {
    kind = b.dataset.kind
    draw()
  }
}
$('.grid').onclick = (e) => {
  const b = e.target.closest('button')
  if (b) showDetail(b.dataset.id)
}
$('#search').oninput = () => draw()
$('.filters').onchange = () => draw()
$('#models').onclick = (e) => {
  e.target.ariaPressed = String(e.target.ariaPressed !== 'true')
  draw()
}
$('#more').onclick = () => draw(true)
$('#root').onclick = () => copy(root)
$('#reset').onclick = () => {
  kind = ''
  $('#search').value = ''
  $('#models').ariaPressed = 'false'
  for (const s of document.querySelectorAll('.filters select')) s.value = ''
  draw()
}
$('#scan').onclick = scan
$('#import').onclick = () => importForm()
$('#close').onclick = () => pop.close()
pop.onclose = () => {
  if (!pop.open) {
    serial++
    inner.replaceChildren()
  }
}
pop.onclick = (e) => {
  if (e.target === pop && e.target.getBoundingClientRect().top > e.clientY) pop.close()
}
refresh().catch(fail)
