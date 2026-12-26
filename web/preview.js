// One reusable source per file. Editing the selection never re-encodes the clip.
export function createPreview({ state, onState, onTime, onError, fallback }) {
  let audio, context, input, gain, file, frame, timer
  let active = false,
    cursor = null,
    generation = 0,
    pending = false
  let lastGain = -1,
    converting = false
  let outside = false
  const bounds = () => {
    const s = state()
    if (outside) return { ...s, a: 0, b: s.duration, fi: 0, fo: 0 }
    return s
  }
  const nativeTime = () => (audio ? audio.currentTime : (state().video?.getCurrentTime?.() ?? 0))
  const current = () => (active ? nativeTime() : (cursor ?? state().a))

  function release() {
    if (!audio) return
    audio.onended = null
    audio.pause()
    input?.disconnect()
    input = null
    URL.revokeObjectURL(audio.src)
    audio.removeAttribute('src')
    audio.load()
    audio = null
  }
  function attach(blob) {
    release()
    audio = new Audio()
    audio.preload = 'auto'
    audio.src = URL.createObjectURL(blob)
    audio.onended = () => {
      if (active) end()
    }
  }
  function load(blob) {
    stop()
    file = blob
    converting = false
    if (blob) attach(blob)
    else release()
  }
  function paint() {
    onState(active, pending)
    onTime(current(), active || cursor !== null)
  }
  function pause(reset = false) {
    generation++
    cancelAnimationFrame(frame)
    clearInterval(timer)
    if (active) cursor = nativeTime()
    if (reset) {
      cursor = null
      outside = false
    }
    if (active || pending) {
      state().video?.pauseVideo?.()
      audio?.pause()
    }
    active = pending = false
    paint()
  }
  function stop() {
    pause(true)
  }
  function seek(t, full = false) {
    if (full) {
      const { a, b } = state()
      outside = t < a || t >= b
    }
    const { video, a, b } = bounds()
    cursor = Math.max(a, Math.min(b - 0.001, t))
    if (active) {
      if (video) video.seekTo(cursor, true)
      else audio.currentTime = cursor
    }
    onTime(cursor, true)
  }
  function applyGain(t, settings = bounds()) {
    if (!gain || !audio) return
    const { a, b, fi, fo, volume } = settings
    const scale = Math.min(1, (b - a) / (fi + fo || 1))
    const fade = Math.max(0, Math.min(1, fi ? (t - a) / (fi * scale) : 1, fo ? (b - t) / (fo * scale) : 1))
    const value = volume * 0.01 * fade
    if (value !== lastGain) {
      gain.gain.setTargetAtTime(value, context.currentTime, 0.006)
      lastGain = value
    }
  }
  function end() {
    if (!state().repeat) return stop()
    seek(bounds().a)
    if (state().video) state().video.playVideo()
    else if (audio.ended || audio.paused) audio.play().catch(() => stop())
  }
  function tick() {
    if (!active) return
    const t = nativeTime()
    const settings = bounds()
    if (t >= settings.b) {
      end()
      return
    }
    applyGain(t, settings)
    onTime(t, true)
  }
  function animate() {
    tick()
    if (active) frame = requestAnimationFrame(animate)
  }
  async function play() {
    if (pending || active) return
    const id = ++generation
    const { a, b, video } = bounds()
    const from = cursor !== null && cursor >= a && cursor < b ? cursor : a
    pending = true
    paint()
    try {
      if (video) {
        video.seekTo(from, true)
        video.playVideo()
      } else {
        if (!audio) throw Error('먼저 파일을 열어 주세요.')
        if (!context) {
          context = new AudioContext({ latencyHint: 'interactive' })
          gain = context.createGain()
          gain.connect(context.destination)
        }
        if (context.state !== 'running') await context.resume()
        if (id !== generation) return
        if (!input) {
          input = context.createMediaElementSource(audio)
          input.connect(gain)
        }
        lastGain = -1
        gain.gain.cancelScheduledValues(context.currentTime)
        gain.gain.value = 0
        applyGain(from)
        audio.currentTime = from
        await audio.play()
      }
      if (id !== generation) return
      pending = false
      active = true
      const latest = bounds()
      if (from < latest.a || from >= latest.b) seek(latest.a)
      paint()
      animate()
      // Background tabs may throttle animation frames.
      if (active)
        timer = setInterval(() => {
          if (document.hidden) tick()
        }, 40)
    } catch (err) {
      if (id !== generation) return
      if (file && !converting && (audio?.error || err.name === 'NotSupportedError')) {
        converting = true
        try {
          const blob = await fallback()
          if (id !== generation) return
          attach(blob)
          pending = false
          return play()
        } catch (error) {
          err = error
        }
      }
      stop()
      onError(err.message)
    }
  }
  function edited(keep) {
    outside = false
    const { a, b } = state()
    if (!keep) return stop()
    if (pending) return
    const t = current()
    if (t < a || t >= b) seek(a)
    if (!active) onTime(current(), cursor !== null)
  }
  return {
    load,
    play,
    pause,
    stop,
    seek,
    edited,
    current,
    get running() {
      return active || pending
    },
    refresh() {
      if (active) applyGain(current())
    },
  }
}
