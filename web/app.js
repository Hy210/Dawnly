import { timeline } from './timeline'
import { createPreview } from './preview'
import { mountTiming, rangeHistory, clock, round, clamp } from './timing'
import { mountMixer, mix, envelope } from './mixer'
import { waveform } from './waveform'
import { surf } from './sample'
import { analyze, encode, direct } from './audio'
import { localImport, youtubeAudio } from './youtube'
import { send, receive, qr } from './transfer'
import { set, del, values as stored } from 'idb-keyval'
const sample = surf()
const $ = (id) => document.getElementById(id)
const icon = (n) => '<svg aria-hidden="true"><use href="#ico-' + n + '"/></svg>'
document.querySelectorAll('[data-i]').forEach((el) => (el.outerHTML = icon(el.dataset.i)))
let ytError = false,
  objectURL,
  installPrompt
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  installPrompt = e
})
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js')
let timer,
  source,
  yt,
  loading = false,
  repeat = false
let duration = 60,
  a = 0,
  b = 30,
  peaks = [],
  ytId
function say(msg, stay = false) {
  clearTimeout(timer)
  $('toast').textContent = msg
  $('toast').hidden = !msg
  if (!stay) timer = setTimeout(() => ($('toast').hidden = true), 4200)
}
async function task(msg, fn) {
  if (loading) return
  loading = true
  const busy = setTimeout(() => say(msg, true), 180)
  $('editor').setAttribute('aria-busy', 'true')
  try {
    await fn()
    say('')
  } catch (e) {
    say(e.message)
  } finally {
    clearTimeout(busy)
    $('editor').removeAttribute('aria-busy')
    loading = false
  }
}
const paintWave = waveform($('wave'))
const values = () => [a, b, round(b - a)]
const syncTimes = mountTiming($('times'), values, change, say, finishEditing)
$('keep').checked = localStorage.getItem('keepPlaying') !== 'off'
$('keep').onchange = () => {
  localStorage.setItem('keepPlaying', $('keep').checked ? 'on' : 'off')
  say($('keep').checked ? '구간을 바꿔도 재생을 유지합니다.' : '구간을 바꾸면 재생을 멈춥니다.')
}
const undoStack = rangeHistory(
  $('undo'),
  $('redo'),
  () => ({ a, b }),
  (range) => {
    if (loading || editing || $('editor').hidden || range.b > duration) return false
    a = range.a
    b = range.b
    finishEditing()
    draw()
    return true
  },
)
let editing = null
function beginEditing() {
  if (!editing) editing = { a, b }
  if (!$('keep').checked && player.running) stop()
}
function finishEditing() {
  undoStack.push(editing)
  editing = null
  if (!player.running && yt?.seekTo && !source && !ytError) yt.seekTo(a, true)
  player.edited($('keep').checked)
}
function change(i, v, held = false) {
  if (loading || !Number.isFinite(v)) return draw()
  beginEditing()
  if (i === 0) a = clamp(v, 0, b - 0.1)
  if (i === 1) b = clamp(v, a + 0.1, duration)
  if (i === 2) {
    if (!held && v > round(duration - a)) say('남은 구간은 최대 ' + clock(duration - a) + '입니다.')
    b = clamp(a + v, a + 0.1, duration)
  }
  viewport.showPoint(i === 0 ? a : b)
  draw()
  if (!held) finishEditing()
}
$('fullRange').onclick = () => {
  if (loading || editing) return
  beginEditing()
  a = 0
  b = duration
  finishEditing()
  viewport.reset()
  draw()
}
for (let n of [10, 15, 30, 60]) {
  let btn = document.createElement('button')
  btn.textContent = n + '초'
  btn.onclick = () => change(2, n)
  $('presets').append(btn)
}
const viewport = timeline({
  read: () => ({ a, b, duration, busy: loading || !!editing }),
  current: () => player.current(),
  paint: draw,
  begin: beginEditing,
  edit: (x, y) => {
    a = x
    b = y
    draw()
  },
  commit: finishEditing,
  cancel: (x, y) => {
    a = x
    b = y
    editing = null
    draw()
  },
  seek: (t) => player.seek(t, true),
  change,
  moveRange: (dt) => {
    if (loading || editing) return
    beginEditing()
    const len = b - a
    a = clamp(a + dt, 0, duration - len)
    b = round(a + len)
    finishEditing()
    viewport.showPoint(a)
    draw()
  },
})
function draw() {
  const { origin, span } = viewport.draw()
  syncTimes()
  envelope(b - a)
  for (let btn of $('presets').children)
    btn.classList.toggle('on', btn.id === 'fullRange' ? a === 0 && b === duration :
      parseInt(btn.textContent) === round(b - a))
  paintWave(peaks, a, b, duration, origin, span)
  showTime(player.current(), player.running || player.current() !== a)
}
new ResizeObserver(draw).observe($('track'))
$('browse').onclick = () => $('file').click()
$('file').onchange = () => {
  let file = $('file').files[0]
  $('file').value = ''
  if (file) openFile(file)
}
function openFile(file, fromURL = false) {
  if (loading) return
  stop()
  $('importBar').hidden = true
  return task('파형을 분석하고 있습니다…', async () => {
    await loadSource(fromURL ? await direct(file) : file, fromURL)
  })
}
async function loadSource(f, fromURL) {
  const info = await analyze(f)
  showEditor()
  if (fromURL) {
    yt?.destroy?.()
    yt = null
    ytId = null
    $('video').hidden = $('marks').hidden = true
  }
  source = f
  peaks = info.peaks
  duration = info.duration
  player.load(f)
  if (!ytId) {
    a = 0
    b = Math.min(duration, 30)
  } else {
    a = Math.min(a, round(duration - 0.1))
    b = Math.min(duration, b)
  }
  $('name').value = f.name.replace(/\.[^.]+$/, '')
  $('sourceLabel').textContent = f.name
  $('notice').hidden = $('hint').hidden = true
  yt?.pauseVideo?.()
  draw()
}
if (localImport) $('urlMode').textContent = 'YouTube · 다운로드 권한이 있는 영상만'
function importVideo(id) {
  stop()
  const controller = new AbortController()
  const bar = $('importBar'), cancel = $('cancelImport'), fallback = $('videoOnly')
  const message = $('importMessage')
  bar.hidden = cancel.hidden = false
  fallback.hidden = true
  message.textContent = 'YouTube에서 오디오를 가져오는 중…'
  cancel.onclick = () => controller.abort()
  fallback.onclick = () => {
    if (loading) return
    bar.hidden = true
    openVideo(id)
  }
  return task('', async () => {
    try {
      const file = await youtubeAudio(id, controller.signal)
      cancel.hidden = true
      message.textContent = '파형을 분석하는 중…'
      await loadSource(file, true)
      bar.hidden = true
    } catch (e) {
      if (controller.signal.aborted) bar.hidden = true
      else {
        message.textContent = e.message
        fallback.hidden = false
      }
    } finally {
      cancel.hidden = true
      cancel.onclick = null
    }
  })
}
function videoId(s) {
  let u = new URL(s),
    host = u.hostname.replace(/^(www\.|m\.|music\.)/, '')
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.port) throw Error()
  let id =
    host === 'youtu.be'
      ? u.pathname.slice(1)
      : host === 'youtube.com'
        ? u.pathname === '/watch'
          ? u.searchParams.get('v')
          : u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1]
        : ''
  if (!/^[\w-]{11}$/.test(id || '')) throw Error()
  return id
}
$('load').onsubmit = (e) => {
  e.preventDefault()
  if (loading) return
  let id, url
  try {
    url = new URL($('url').value.trim())
  } catch {
    return say('올바른 링크를 입력하세요.')
  }
  if (!/(^|\.)(youtube\.com|youtu\.be)$/.test(url.hostname)) return openFile(url.href, true)
  $('importBar').hidden = true
  try {
    id = videoId($('url').value.trim())
  } catch {
    return say('올바른 YouTube 영상 링크를 입력하세요.')
  }
  if (localImport) return importVideo(id)
  openVideo(id)
}
function openVideo(id) {
  ytError = false
  $('notice').hidden = true
  stop()
  showEditor()
  player.load(null)
  $('name').value = ''
  yt?.destroy?.()
  yt = null
  $('marks').hidden = false
  ytId = id
  source = null
  peaks = []
  a = 0
  b = 30
  duration = 60
  draw()
  $('sourceLabel').textContent = 'YouTube · 원본 파일 필요'
  $('video').hidden = $('hint').hidden = false
  $('video').innerHTML = '<div id="player"></div>'
  $('hint').textContent = '영상에서 구간을 지정한 후 같은 원본 파일을 선택해 MP3로 저장하세요.'
  function init() {
    if (ytId !== id || source) return
    yt = new YT.Player('player', {
      videoId: id,
      playerVars: { playsinline: 1, origin: location.origin },
      events: {
        onReady() {
          if (!source && yt.getDuration() > 0.1) {
            duration = Math.floor(yt.getDuration() * 10) / 10
            b = Math.min(duration, 30)
            draw()
          }
        },
        onStateChange(e) {
          if (
            !source &&
            e.data === 1 &&
            yt.getDuration() > 0.1 &&
            duration !== Math.floor(yt.getDuration() * 10) / 10
          ) {
            duration = Math.floor(yt.getDuration() * 10) / 10
            b = Math.min(b, duration)
            draw()
          }
        },
        onError(event) {
          if (ytId !== id || source) return
          stop()
          ytError = true
          $('marks').hidden = true
          const reason =
            {
              101: '외부 재생이 제한된 영상입니다.',
              150: '외부 재생이 제한된 영상입니다.',
              153: '플레이어 출처를 확인하지 못했습니다.',
              100: '비공개 또는 삭제된 영상입니다.',
            }[event.data] || '영상을 재생할 수 없습니다.'
          $('notice').hidden = false
          $('notice').textContent = reason + ' (오류 ' + event.data + ') '
          const link = document.createElement('a')
          link.href = 'https://www.youtube.com/watch?v=' + id
          link.target = '_blank'
          link.rel = 'noopener'
          link.textContent = 'YouTube에서 열기 ↗'
          $('notice').append(link)
          $('hint').textContent = '보유한 원본을 파일 선택으로 열면 편집할 수 있습니다.'
        },
      },
    })
  }
  if (window.YT?.Player) init()
  else {
    window.onYouTubeIframeAPIReady = init
    let s = document.createElement('script')
    s.src = 'https://www.youtube.com/iframe_api'
    s.onerror = () => say('YouTube 연결을 확인하세요.')
    document.head.append(s)
  }
}
function showTime(t, visible) {
  const progress = clock(t) + ' / ' + clock(t < a || t >= b ? duration : b)
  if ($('progress').value !== progress) $('progress').value = progress
  const length = visible ? clock(t) + ' / ' + clock(duration) : clock(duration)
  if ($('length').textContent !== length) $('length').textContent = length
  viewport.cursor(t, visible)
}
const player = createPreview({
  state: () => ({
    a,
    b,
    duration,
    ...editing,
    repeat: repeat || !!editing,
    video: source ? null : yt,
    ...mix(),
  }),
  onState(active, pending) {
    const name = pending ? '준비 중' : active ? '일시정지' : '재생'
    $('play').title = name
    $('play').setAttribute('aria-label', name)
    $('play').innerHTML = icon(pending ? 'loader-circle' : active ? 'pause' : 'play')
    $('play').classList.toggle('pending', pending)
  },
  onTime: showTime,
  onError: say,
  fallback: async () => {
    if (loading) throw Error('처리 중입니다. 잠시 후 재생하세요.')
    loading = true
    say('브라우저에서 지원하지 않는 형식입니다. 미리 듣기용 파일을 한 번 변환합니다.', true)
    try {
      return await encode(source, 0, duration, 0, 0, 100, false)
    } finally {
      loading = false
      say('')
    }
  },
})
function stop() {
  player.stop()
}
async function render() {
  if (!source) throw Error('편집할 원본 영상 또는 음원 파일을 선택하세요.')
  const { fi, fo, volume } = mix()
  return encode(source, a, b, fi, fo, volume, $('normalize').checked)
}
$('play').onclick = () => {
  if (player.running) return player.pause()
  if (loading) return
  if (!source && ytError) return say('외부 재생이 불가능합니다. 원본 파일을 선택하세요.')
  if (!source && ytId && !yt?.seekTo) return say('플레이어 준비 중입니다.')
  if (source) yt?.pauseVideo?.()
  player.play()
}
$('loop').onclick = () => {
  repeat = !repeat
  $('loop').classList.toggle('on', repeat)
  $('loop').setAttribute('aria-pressed', repeat)
}
mountMixer(() => {
  envelope(b - a)
  player.refresh()
})

function modal(title, body) {
  $('title').textContent = title
  $('content').innerHTML = body
  if (!$('modal').open) $('modal').showModal()
}
$('close').onclick = () => $('modal').close()
$('modal').onclose = () => {
  $('content').innerHTML = ''
  if (objectURL) URL.revokeObjectURL(objectURL)
}
async function share(f, received = false) {
  const file = new File([f.blob], f.name, { type: 'audio/mpeg' })
  objectURL = URL.createObjectURL(file)
  modal(
    '알람음이 준비됐어요',
    '<audio controls></audio><a class="primary" download>' +
      icon('download') +
      ' MP3 다운로드</a><div id="actions"></div><p>다운로드 후 시계 앱에서 알람음 → 내 소리 또는 +를 눌러 파일을 선택하세요.</p>',
  )
  const content = $('content')
  content.querySelector('audio').src = objectURL
  const link = content.querySelector('a')
  link.href = objectURL
  link.download = f.name
  if (navigator.canShare?.({ files: [file] })) {
    let btn = document.createElement('button')
    btn.textContent = '파일 공유'
    btn.className = 'outline'
    btn.onclick = () => navigator.share({ files: [file] }).catch(() => {})
    $('actions').append(btn)
  }
  if (received) return
  let section = document.createElement('details')
  section.innerHTML =
    '<summary>QR로 전송하기 ' +
    icon('chevron-down') +
    '</summary><p>암호화한 MP3만 10분간 전송 서버에 보관합니다.</p><input type="password" placeholder="전송 비밀번호" autocomplete="off"><button class="outline">QR 만들기</button><p></p>'
  $('actions').append(section)
  const btn = section.querySelector('button'),
    input = section.querySelector('input')
  input.hidden = localStorage.paired === 'yes'

  input.placeholder = '첫 전송 시 비밀번호 · 30일간 기억'
  btn.onclick = async () => {
    const msg = section.lastElementChild
    if (!input.hidden && !input.value) {
      msg.textContent = '이 기기에서 QR 전송을 허용할 비밀번호를 입력하세요.'
      return
    }
    btn.disabled = true
    msg.textContent = 'QR 생성 중…'
    try {
      let img = new Image()
      img.src = await send(f.blob, input.value)
      img.alt = '10분간 유효한 전송 QR'
      localStorage.paired = 'yes'
      input.hidden = true
      input.value = ''
      msg.replaceChildren(img, '휴대폰 카메라로 스캔하세요.')
      img.scrollIntoView({ block: 'nearest' })
    } catch (e) {
      if (e.message.includes('비밀번호')) {
        input.hidden = false
        localStorage.removeItem('paired')
      }
      msg.textContent = e.message
    } finally {
      btn.disabled = false
    }
  }
}
$('mobile').onclick = async () => {
  if (installPrompt) {
    await installPrompt.prompt()
    installPrompt = null
    return
  }
  modal(
    '휴대폰에 Dawnly 설치',
    '<p>안드로이드 Chrome에서 열고 메뉴의 홈 화면에 추가 → 설치를 선택하세요.</p><img alt="Dawnly 접속 QR" src="' +
      (await qr(location.origin + '/')) +
      '"><p>설치 후 파일 앱에서 공유 → Dawnly로 음원을 열 수 있습니다.</p>',
  )
}
$('save').onclick = () => {
  stop()
  task('알람음을 만들고 있습니다…', async () => {
    const blob = await render()
    const name =
      ($('name')
        .value.trim()
        .replace(/[\\/:*?"<>|]/g, '_') || 'Dawnly') + '.mp3'
    const f = {
      id: crypto.randomUUID(),
      name,
      size: blob.size,
      blob,
      date: new Date().toLocaleDateString('ko-KR'),
      time: Date.now(),
    }
    let saved = true
    try {
      await set(f.id, f)
      await rows($('last'), 3)
    } catch {
      saved = false
    }
    await share(f)
    if (!saved) $('title').textContent = '보관함 저장 실패 · 지금 다운로드하세요'
  })
}
function tab(lib) {
  stop()
  yt?.pauseVideo?.()
  $('studio').classList.toggle('on', !lib)
  $('library').classList.toggle('on', lib)
  $('editor').hidden = lib
  $('shelf').hidden = !lib
  if (!lib) {
    $('list').innerHTML = ''
    draw()
  }
}
$('studio').onclick = () => tab(false)
async function library() {
  tab(true)
  await rows($('list'))
}
async function rows(target, limit = Infinity) {
  const files = (await stored()).sort((x, y) => y.time - x.time).slice(0, limit)
  target.innerHTML = files.length ? '' : '<p>저장한 알람음이 여기에 표시됩니다.</p>'
  if (target === $('last')) $('recent').hidden = !files.length
  for (let f of files) {
    let el = document.createElement('div')
    el.className = 'item'
    el.innerHTML =
      '<h2></h2><small>' +
      f.date +
      ' · ' +
      (f.size / 1048576).toFixed(2) +
      ' MB</small><button class="outline">' +
      icon('qr-code') +
      ' 듣기 · 전송</button><button title="삭제">' +
      icon('trash-2') +
      '</button>'
    el.firstChild.textContent = f.name
    el.children[2].onclick = () => task('QR 생성 중…', () => share(f))
    el.children[3].onclick = () => {
      if (confirm(f.name + ' 파일을 이 기기 보관함에서 삭제할까요?'))
        task('삭제 중…', async () => {
          await del(f.id)
          await rows(target, limit)
          if (target !== $('last')) await rows($('last'), 3)
        })
    }
    target.append(el)
  }
}
$('library').onclick = () => task('보관함 로딩 중…', library)
draw()
const fragment = location.hash.slice(1)
if (!fragment.startsWith('get=')) history.replaceState(null, '', '/')
async function incoming() {
  if (fragment.startsWith('get=')) {
    const token = fragment.slice(4)
    await share({ blob: await receive(token), name: 'Dawnly.mp3' }, true)
    history.replaceState(null, '', '/')
  } else if (fragment.startsWith('incoming=')) {
    const cache = await caches.open('incoming'),
      path = '/incoming/' + fragment.slice(9)
    const item = await cache.match(path)
    if (!item) throw Error('공유 파일을 찾지 못했습니다.')
    const file = new File([await item.blob()], decodeURIComponent(item.headers.get('X-Name')))
    await cache.delete(path)
    await openFile(file)
  } else if (fragment.startsWith('url=')) {
    $('url').value = decodeURIComponent(fragment.slice(4)).match(/https?:\/\/\S+/)?.[0] || ''
    say('공유한 링크를 확인하고 불러오기를 누르세요.')
  } else if (fragment === 'large') say('128MB 이하의 파일을 선택하세요.')
}

function mark(start) {
  if (!yt?.getCurrentTime) return
  if (!player.running) yt.pauseVideo()
  let t = clamp(yt.getCurrentTime(), 0, duration)
  if (!start && t <= a) return say('종료 위치는 시작점보다 뒤에 있어야 합니다.')
  beginEditing()
  if (start) {
    a = Math.min(t, round(duration - 0.1))
    if (a >= b) b = Math.min(duration, round(a + 30))
  } else b = t
  finishEditing()
  draw()
}
$('markA').onclick = () => mark(true)
$('markB').onclick = () => mark(false)
function trimAtCursor(end) {
  if (loading || editing) return
  const point = round(player.current())
  if (end ? point <= a : point >= b) {
    const length = round(b - a)
    beginEditing()
    if (end) {
      b = Math.max(0.1, point)
      a = Math.max(0, round(b - length))
    } else {
      a = Math.min(round(duration - 0.1), point)
      b = Math.min(duration, round(a + length))
    }
    finishEditing()
    draw()
    return
  }
  change(end ? 1 : 0, point)
}
$('setStart').onclick = () => trimAtCursor(false)
$('setEnd').onclick = () => trimAtCursor(true)
document.addEventListener('keydown', (e) => {
  if (
    $('editor').hidden ||
    $('modal').open ||
    e.target.matches('input,textarea') ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    e.repeat
  )
    return
  if (e.code === 'KeyI' || e.code === 'KeyO') trimAtCursor(e.code === 'KeyO')
})

function showEditor(isSample = false) {
  editing = null
  viewport.reset()
  undoStack.reset()

  $('sample').hidden = !isSample
  $('back').hidden = isSample
  tab(false)
}
$('back').onclick = () => {
  if (loading) return
  stop()
  yt?.destroy?.()
  yt = null
  ytId = null
  source = null
  peaks = []
  $('importBar').hidden = true
  $('marks').hidden = $('video').hidden = $('hint').hidden = $('notice').hidden = true
  source = sample.file
  peaks = sample.peaks
  duration = sample.duration
  a = 5
  b = 35
  $('name').value = '새벽 파도'
  $('sourceLabel').textContent = '새벽 파도.wav'
  showEditor(true)
  player.load(sample.file)
  draw()
  $('url').value = ''
}
$('all').onclick = () => $('library').click()
rows($('last'), 3).catch(() => ($('recent').hidden = true))
window.addEventListener('dragover', (e) => {
  e.preventDefault()
  document.body.classList.add('drop')
})
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('drop')
})
window.addEventListener('drop', (e) => {
  e.preventDefault()
  document.body.classList.remove('drop')
  if (e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0])
})

$('reset').onclick = () => {
  stop()
  $('play').click()
}
document.addEventListener('keydown', (e) => {
  if (
    e.code === 'Space' &&
    !e.repeat &&
    !$('editor').hidden &&
    !$('modal').open &&
    e.target === document.body
  ) {
    e.preventDefault()
    $('play').click()
  }
})
$('back').click()
incoming().catch((e) => say(e.message, true))
