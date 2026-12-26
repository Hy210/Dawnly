export const round = (v) => Math.round(v * 10) / 10
export const clamp = (x, min, max) => round(Math.max(min, Math.min(max, x)))
export function clock(v) {
  const t = Math.round(v * 10)
  return (
    String(Math.floor(t / 600)).padStart(2, '0') +
    ':' +
    String(Math.floor(t / 10) % 60).padStart(2, '0') +
    '.' +
    (t % 10)
  )
}

function repeatPress(button, step, finish) {
  let timeout,
    start,
    pointer = null
  function end() {
    if (pointer === null) return
    pointer = null
    clearTimeout(timeout)
    button.classList.remove('held')
    finish()
  }
  function advance() {
    const held = performance.now() - start
    step(held > 3000 ? 1 : held > 1500 ? 0.5 : 0.1)
    timeout = setTimeout(advance, held > 850 ? 65 : 110)
  }
  button.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0 || button.disabled) return
    e.preventDefault()
    document.activeElement?.blur()
    pointer = e.pointerId
    button.setPointerCapture(pointer)
    button.classList.add('held')
    start = performance.now()
    step(0.1)
    timeout = setTimeout(advance, 360)
  }
  button.onpointerup = button.onpointercancel = button.onlostpointercapture = end
  button.oncontextmenu = (e) => e.preventDefault()
  window.addEventListener('blur', end)
  document.addEventListener('visibilitychange', end)
  // Keyboard and assistive technology clicks have no pointerdown.
  button.onclick = (e) => {
    if (e.detail === 0) {
      step(0.1)
      finish()
    }
  }
}

export function mountTiming(container, values, change, say, finish) {
  const controls = ['시작', '종료', '길이'].map((label, i) => {
    const el = document.createElement('div')
    el.className = 'time'
    el.innerHTML =
      '<span>' +
      label +
      '</span><div class="clock"><button aria-label="' +
      label +
      ' 감소">−</button><input aria-label="' +
      label +
      '" inputmode="decimal" spellcheck="false"><button aria-label="' +
      label +
      ' 증가">+</button></div>'
    const input = el.querySelector('input')
    const adjust = (delta) => change(i, round(values()[i] + delta), true)
    input.onfocus = () => input.select()
    input.onkeydown = (e) => {
      if (e.key === 'Enter') input.blur()
      if (e.key === 'Escape') {
        input.value = clock(values()[i])
        input.blur()
      }
      if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault()
        adjust((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 1 : 0.1))
        input.value = clock(values()[i])
        finish()
      }
    }
    input.onblur = () => {
      const s = input.value.trim().replace(',', '.')
      if (s === clock(values()[i])) return
      if (!/^(?:\d+:)?\d+(?:\.\d+)?$/.test(s)) say('초 또는 분:초 형식으로 입력하세요.')
      else
        change(
          i,
          s.split(':').reduce((t, n) => t * 60 + Number(n), 0),
        )
      input.value = clock(values()[i])
    }
    el.querySelectorAll('button').forEach((btn, j) => repeatPress(btn, (n) => adjust(j ? n : -n), finish))
    container.append(el)
    return input
  })
  return () =>
    controls.forEach((el, i) => {
      if (document.activeElement !== el) el.value = clock(values()[i])
    })
}
// Record one range per gesture, even if a hold generated many steps.
export function rangeHistory(undo, redo, read, restore) {
  const past = [],
    future = []
  function sync() {
    undo.disabled = !past.length
    redo.disabled = !future.length
  }
  function travel(from, to) {
    if (!from.length) return
    const previous = read()
    if (!restore(from[from.length - 1])) return
    to.push(previous)
    from.pop()
    sync()
  }
  undo.onclick = () => travel(past, future)
  redo.onclick = () => travel(future, past)
  document.addEventListener('keydown', (event) => {
    if (
      !(event.ctrlKey || event.metaKey) ||
      event.target.matches('input,textarea') ||
      document.querySelector('dialog[open]')
    )
      return
    const key = event.key.toLowerCase()
    if (key !== 'z' && key !== 'y') return
    event.preventDefault()
    if (key === 'y' || event.shiftKey) redo.click()
    else undo.click()
  })
  return {
    reset() {
      past.length = 0
      future.length = 0
      sync()
    },
    push(before) {
      if (!before) return
      const next = read()
      if (next.a === before.a && next.b === before.b) return
      if (past.length >= 80) past.shift()
      past.push(before)
      future.length = 0
      sync()
    },
  }
}
