const side = 160
const clamp = (n, limit) => Math.max(-limit, Math.min(limit, n))

export async function prepareCrop(file) {
  if (file.size > 8 * 1024 * 1024) throw Error('图片不能超过 8 MB')
  const head = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()))
  if (!head.startsWith('\xff\xd8\xff') && !head.startsWith('\x89PNG\r\n\x1a\n') &&
      !(head.startsWith('RIFF') && head.slice(8) === 'WEBP'))
    throw Error('请选择 JPG、PNG 或 WebP 图片')
  let image
  try {
    image = await createImageBitmap(file)
  } catch {
    throw Error('无法读取图片，请重新选择')
  }
  return (form) => {
    if (!form.isConnected || !form.closest('dialog[open]')) return image.close()
    const grid = form.querySelector('.avatar-grid')
    const preview = form.querySelector('.oc-preview .account-face')
    const editor = document.createElement('div')
    editor.className = 'avatar-crop'
    editor.innerHTML = `<canvas width="${side}" height="${side}" tabindex="0" aria-label="拖动或用方向键调整头像位置"></canvas>
      <div><span>拖动调整位置</span>
        <label for="avatar-zoom">缩放</label>
        <input type="range" id="avatar-zoom" min="1" max="4" step="0.05" value="1">
        <button type="button" id="cancel-crop">取消裁剪</button></div>`
    grid.hidden = true
    grid.after(editor)
    const canvas = editor.querySelector('canvas')
    const ctx = canvas.getContext('2d')
    const thumb = document.createElement('canvas')
    thumb.width = thumb.height = side
    preview.style.backgroundImage = 'none'
    preview.replaceChildren(thumb)
    const thumbCtx = thumb.getContext('2d')
    const zoom = editor.querySelector('input')
    let x = 0, y = 0, drag
    function draw() {
      const scale = side / Math.min(image.width, image.height) * zoom.valueAsNumber
      const w = image.width * scale, h = image.height * scale
      x = clamp(x, (w - side) / 2)
      y = clamp(y, (h - side) / 2)
      ctx.clearRect(0, 0, side, side)
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(image, (side - w) / 2 + x, (side - h) / 2 + y, w, h)
      thumbCtx.clearRect(0, 0, side, side)
      thumbCtx.drawImage(canvas, 0, 0)
    }
    zoom.oninput = draw
    canvas.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return
      canvas.setPointerCapture(e.pointerId)
      drag = { left: e.clientX, top: e.clientY, x, y }
    }
    canvas.onpointermove = (e) => {
      if (!drag || !canvas.hasPointerCapture(e.pointerId)) return
      const ratio = side / canvas.clientWidth
      x = drag.x + (e.clientX - drag.left) * ratio
      y = drag.y + (e.clientY - drag.top) * ratio
      draw()
    }
    canvas.onlostpointercapture = () => { drag = null }
    canvas.onkeydown = (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
      e.preventDefault()
      e.stopPropagation()
      x += e.key === 'ArrowLeft' ? -3 : e.key === 'ArrowRight' ? 3 : 0
      y += e.key === 'ArrowUp' ? -3 : e.key === 'ArrowDown' ? 3 : 0
      draw()
    }
    draw()
    return {
      pixels() {
        const bytes = ctx.getImageData(0, 0, side, side).data
        let binary = ''
        for (let i = 0; i < bytes.length; i += 8192)
          binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
        return btoa(binary)
      },
      dispose() {
        image.close()
        editor.remove()
        grid.hidden = false
      },
    }
  }
}
