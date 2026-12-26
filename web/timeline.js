import { clock, clamp, round } from './timing'
const $ = (id) => document.getElementById(id)
const bound = (t, min, max) => Math.max(min, Math.min(max, t))

export function timeline({ read, paint, begin, edit, commit, cancel, seek, current, change, moveRange }) {
  const track = $('track'),
    pan = $('pan'),
    guide = $('guide')
  let origin = 0,
    span = 0,
    total = 0,
    gesture,
    lastScale,
    focused,
    pinch
  const touches = new Map()
  const ratio = (time) => (time - origin) / span
  const percent = (x) => 100 * x + '%'
  const pct = (t) => percent(ratio(t))
  const minSpan = () => Math.min(2, total)
  function reset() {
    origin = 0
    span = total = read().duration
    gesture = focused = pinch = null
    touches.clear()
    hideGuide()
  }
  function zoom(size, anchor, fraction = 0.5) {
    if (gesture) return
    span = bound(size, minSpan(), total)
    origin = bound(anchor - span * fraction, 0, total - span)
    hideGuide()
    paint()
  }
  function center() {
    const { a, b } = read()
    const point = focused ?? current()
    return ratio(point) >= 0 && ratio(point) <= 1 ? point : bound((a + b) / 2, origin, origin + span)
  }
  function showPoint(t) {
    if (gesture || span >= total) return
    if (ratio(t) < 0.02 || ratio(t) > 0.98) origin = bound(t - span * 0.5, 0, total - span)
    focused = t
  }
  $('zoomIn').onclick = () => zoom(span / 2, center())
  $('zoomOut').onclick = () => zoom(span * 2, origin + span / 2)
  $('zoomReset').onclick = () => zoom(total, 0)
  $('zoomFit').onclick = () => {
    const { a, b } = read()
    zoom((b - a) * 1.25, (a + b) / 2)
  }
  track.onwheel = (e) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const r = track.getBoundingClientRect(),
      x = bound((e.clientX - r.left) / r.width, 0, 1)
    zoom(span * (e.deltaY > 0 ? 1.5 : 1 / 1.5), origin + span * x, x)
  }
  function draw() {
    const { duration, a, b } = read()
    if (duration !== total || !span) reset()
    const left = ratio(a),
      right = ratio(b)
    const l = bound(left, 0, 1),
      r = bound(right, 0, 1)
    $('selection').hidden = $('moveRange').hidden = left > 1 || right < 0
    for (const el of [$('selection'), $('moveRange')]) {
      el.style.left = percent(l)
      el.style.width = percent(r - l)
    }
    $('moveRange').classList.toggle('compact', (r - l) * track.clientWidth < 105)
    if ($('moveRange').classList.contains('compact')) {
      $('moveRange').style.left = percent(bound((l + r) / 2, 0.04, 0.96))
      $('moveRange').style.width = '30px'
    }
    const shownFrom = bound((origin - a) / (b - a), 0, 1)
    const shownTo = bound((origin + span - a) / (b - a), 0, 1)
    track
      .querySelector('.fadeLine')
      .setAttribute(
        'viewBox',
        [100 * shownFrom, 0, 100 * Math.max(0.0001, shownTo - shownFrom), 100].join(' '),
      )
    $('selection').classList.toggle('short', (r - l) * track.clientWidth < 135)
    $('left').hidden = left < -0.00001
    $('right').hidden = right > 1.00001
    $('left').classList.toggle('edge', left < 0.2)
    $('left').classList.toggle('end', left > 0.8)
    $('right').classList.toggle('edge', right > 0.8)
    $('right').classList.toggle('begin', right < 0.2)
    for (const [id, t, min, max] of [
      ['left', a, 0, b - 0.1],
      ['right', b, a + 0.1, total],
      ['moveRange', a, 0, total - (b - a)],
    ]) {
      const el = $(id)
      el.dataset.time = clock(t)
      el.setAttribute('aria-valuenow', t)
      el.setAttribute('aria-valuemin', round(min))
      el.setAttribute('aria-valuemax', round(max))
      el.setAttribute('aria-valuetext', clock(t))
    }
    const label = origin + '-' + span
    if (label !== lastScale) {
      lastScale = label
      $('scale').innerHTML = Array.from({ length: 5 }, (_, i) => {
        const stamp = clock(origin + (i * span) / 4)
        return '<div>' + (span < 10 ? stamp : stamp.split('.')[0]) + '</div>'
      }).join('')
      $('zoomReset').textContent = span === total ? '전체' : Number((total / span).toFixed(1)) + '×'
      $('zoomOut').disabled = span === total
      $('zoomIn').disabled = span <= minSpan()
      pan.hidden = span === total
      $('viewBox').style.width = percent(span / total)
      $('viewBox').style.left = percent(origin / total)
    }
    $('panSelection').style.left = percent(a / total)
    $('panSelection').style.width = percent((b - a) / total)
    return { origin, span }
  }
  function cursor(t, visible) {
    $('cursor').style.display = visible && ratio(t) >= 0 && ratio(t) <= 1 ? 'block' : 'none'
    $('cursor').style.left = pct(t)
  }
  function at(x, rect) {
    return bound(origin + ((x - rect.left) / rect.width) * span, 0, total)
  }
  function hideGuide() {
    guide.hidden = true
  }
  function hint(t) {
    guide.hidden = false
    guide.style.left = pct(t)
    guide.firstElementChild.textContent = clock(t)
    guide.firstElementChild.style.transform =
      'translateX(' + -100 * bound((ratio(t) - 0.04) / 0.92, 0, 1) + '%)'
  }
  function down(e) {
    if (e.pointerType === 'touch' && e.currentTarget === track && gesture && touches.size === 1) {
      const g = gesture
      gesture = null
      if (g.moved && !['seek', 'pan'].includes(g.kind)) cancel(g.a, g.b)
      delete track.dataset.drag
      hideGuide()
      touches.set(e.pointerId, e.clientX)
      track.setPointerCapture(e.pointerId)
      const [x, y] = touches.values()
      pinch = {
        rect: g.rect,
        anchor: at((x + y) / 2, g.rect),
        span,
        distance: Math.max(1, Math.abs(x - y)),
      }
      return
    }
    if (!e.isPrimary || e.button !== 0 || gesture || pinch || read().busy) return
    if (e.pointerType === 'touch' && e.currentTarget === track) touches.set(e.pointerId, e.clientX)
    const { a, b } = read()
    const kind =
      e.currentTarget === pan
        ? 'pan'
        : e.target.closest('#left')
          ? 'left'
          : e.target.closest('#right')
            ? 'right'
            : e.target.closest('#moveRange')
              ? 'move'
              : 'seek'
    const rect = e.currentTarget.getBoundingClientRect()
    gesture = { kind, a, b, rect, origin, x: e.clientX, y: e.clientY, id: e.pointerId }
    e.currentTarget.setPointerCapture(e.pointerId)
    hideGuide()
  }
  function motion(e) {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, e.clientX)
    if (pinch) {
      if (touches.size === 2) {
        const [x, y] = touches.values()
        const fraction = ((x + y) / 2 - pinch.rect.left) / pinch.rect.width
        zoom((pinch.span * pinch.distance) / Math.max(1, Math.abs(x - y)), pinch.anchor, fraction)
      }
      return
    }
    const g = gesture
    if (!g) {
      if (e.pointerType === 'mouse' && e.currentTarget === track && !e.target.closest('b,#moveRange'))
        hint(at(e.clientX, track.getBoundingClientRect()))
      else hideGuide()
      return
    }
    if (g.id !== e.pointerId) return
    const dx = e.clientX - g.x
    if (!g.moved && Math.abs(dx) < (e.pointerType === 'touch' ? 6 : 3)) return
    if (!g.moved) {
      if (!['seek', 'pan'].includes(g.kind)) begin()
      g.moved = true
      track.dataset.drag = g.kind
    }
    if (g.kind === 'pan') {
      origin = bound(g.origin + (dx / g.rect.width) * total, 0, total - span)
      paint()
      return
    }
    if (g.kind === 'seek') {
      focused = at(e.clientX, g.rect)
      hint(focused)
      seek(focused)
      return
    }
    // Anchor the drag to the original boundary, including off-centre grips.
    const delta = (dx / g.rect.width) * span * (g.fine ??= e.shiftKey ? 0.1 : 1)
    let { a, b } = g
    if (g.kind === 'left') a = clamp(a + delta, 0, b - 0.1)
    if (g.kind === 'right') b = clamp(b + delta, a + 0.1, total)
    if (g.kind === 'move') {
      const length = b - a
      a = clamp(a + delta, 0, total - length)
      b = round(a + length)
    }
    focused = g.kind === 'right' ? b : a
    edit(a, b)
  }
  function up(e, aborted = false) {
    touches.delete(e.pointerId)
    if (pinch) {
      if (!touches.size) pinch = null
      return
    }
    const g = gesture
    if (!g || g.id !== e.pointerId) return
    if (!aborted && e.type === 'pointerup') motion(e)
    gesture = null
    delete track.dataset.drag
    hideGuide()
    if (g.kind === 'pan') {
      if (!g.moved && !aborted) zoom(span, ((g.x - g.rect.left) / g.rect.width) * total)
    } else if (g.kind === 'seek') {
      if (!aborted && !g.moved) {
        focused = at(e.clientX, g.rect)
        seek(focused)
      }
    } else if (g.moved) {
      if (aborted) cancel(g.a, g.b)
      else {
        commit()
        if (ratio(focused) < 0 || ratio(focused) > 1) {
          showPoint(focused)
          paint()
        }
      }
    } else if (!aborted) {
      focused = g.kind === 'right' ? g.b : g.a
      if (g.kind === 'left' || g.kind === 'right') seek(g.kind === 'right' ? Math.max(g.a, g.b - 0.1) : g.a)
    }
  }
  for (const el of [track, pan]) {
    el.onpointerdown = down
    el.onpointermove = motion
    el.onpointerup = (e) => up(e)
    el.onlostpointercapture = el.onpointercancel = (e) => up(e, true)
    el.oncontextmenu = (e) => e.preventDefault()
  }
  track.onpointerleave = () => {
    if (!gesture) hideGuide()
  }
  for (const [id, index] of [
    ['left', 0],
    ['right', 1],
    ['moveRange', 2],
  ]) {
    $(id).onkeydown = (e) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || gesture) return
      e.preventDefault()
      const { a, b } = read(),
        dt = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 0.1)
      if (index === 2) moveRange(dt)
      else change(index, (index ? b : a) + dt)
    }
  }
  return { draw, reset, cursor, showPoint }
}
