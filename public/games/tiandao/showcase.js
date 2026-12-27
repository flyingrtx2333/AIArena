// A silent, smaller cut for the lobby. A single decoder survives resizes.
// The lobby calls pause when another game or a modal takes over.
let trailer
function preview() {
  const video = document.createElement('video')
  video.loop = video.playsInline = video.muted = true
  video.src = '/games/tiandao/preview.mp4'
  return video
}

export function tiandao(ctx, w, h, mask, request) {
  const poster = new Image()
  poster.onload = request
  poster.src = '/games/tiandao/poster.webp'
  let playing = false
  const span = Math.min(w, h * 1.98)
  const fade = ctx.createLinearGradient(w / 2 - span * 0.512, 0, w / 2 + span * 0.512, 0)
  for (const p of [0, 0.13, 0.87, 1]) fade.addColorStop(p, p === 0 || p === 1 ? '#000001' : '#00000100')
  function render(t, x, y) {
    if (!t) render.pause()
    else if (!playing) {
      playing = true
      trailer ??= preview()
      trailer.play().catch(() => {}) // Keep the poster if autoplay is disabled.
    }
    const video = playing && !trailer.error && trailer.readyState >= 2
    const frame = video ? trailer : poster
    if (!video && !poster.naturalWidth) return
    const width = span * 1.06,
      height = width * (video ? trailer.videoHeight / trailer.videoWidth : poster.height / poster.width)
    ctx.drawImage(frame, (w - width) / 2 + x * span * 0.013, (h - height) / 2 + y * span * 0.01, width, height)
    ctx.fillStyle = fade
    ctx.fillRect(0, 0, w, h)
  }
  render.pause = () => {
    playing = false
    trailer?.pause()
  }
  return render
}
