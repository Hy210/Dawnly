// Only rebuild bars when the file or canvas size changes. Moving the
// selection updates the clipping rectangle and envelope, not the audio data.
export function waveform(canvas) {
  const color = canvas.cloneNode()
  color.removeAttribute('id')
  canvas.after(color)
  let cached, width, height, lastStart, lastSpan, max
  function bars(peaks, w, h, start, span) {
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    const [base, active] = [canvas, color].map((el) => {
      el.width = w * ratio
      el.height = h * ratio
      const ctx = el.getContext('2d')
      ctx.scale(ratio, ratio)
      return ctx
    })
    const gradient = active.createLinearGradient(0, 0, w, 0)
    ;['#9879ff', '#968bff', '#64adff', '#4fdced', '#48ecd0'].forEach((c, i) =>
      gradient.addColorStop(i / 4, c),
    )
    const gap = w < 600 ? 2.6 : 3.4
    const path = new Path2D()
    for (let x = 0; x < w; x += gap) {
      let peak = 0
      for (
        let i = Math.floor((start + (x / w) * span) * peaks.length);
        i < Math.min(peaks.length, (start + ((x + gap) / w) * span) * peaks.length);
        i++
      )
        peak = Math.max(peak, peaks[i])
      const size = Math.max(3, h * 0.87 * Math.pow(peak / max, 0.78))
      path.roundRect(x, (h - size) / 2, gap * 0.68, size, 1)
    }
    base.fillStyle = '#485569'
    base.fill(path)
    active.fillStyle = gradient
    active.fill(path)
  }
  return (peaks, a, b, duration, start, span) => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    if (peaks !== cached) max = peaks.reduce((acc, x) => Math.max(acc, x), 0.001)
    if (peaks !== cached || w !== width || h !== height || start !== lastStart || span !== lastSpan) {
      lastStart = start
      lastSpan = span
      cached = peaks
      width = w
      height = h
      bars(peaks, w, h, start / duration, span / duration)
    }
    color.style.clipPath =
      'inset(0 ' +
      100 * Math.max(0, 1 - (b - start) / span) +
      '% 0 ' +
      100 * Math.max(0, (a - start) / span) +
      '%)'
  }
}
