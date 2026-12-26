import { FFmpeg } from '@ffmpeg/ffmpeg'
let engine: FFmpeg | undefined
const limit = 128 * 1024 ** 2
export async function direct(link: string) {
  const u = new URL(link)
  if (u.protocol !== 'https:' && u.origin !== location.origin) throw Error('HTTPS 파일 주소를 입력하세요.')
  const res = await fetch(u, { credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(() => {
    throw Error('링크 접근 실패 · 직접 다운로드 후 파일을 선택하세요. (CORS 또는 네트워크 오류)')
  })
  if (!res.ok || !res.body || res.headers.get('Content-Type')?.includes('text/'))
    throw Error('직접 열 수 있는 오디오·영상 파일 주소를 확인하세요.')
  const reader = res.body.getReader()
  let size = 0
  const chunks: BlobPart[] = []
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw Error('128MB 이하의 파일을 선택하세요.')
    }
    chunks.push(value)
  }
  return new File(chunks, u.pathname.split('/').pop() || 'Dawnly')
}
let loadedFile: File | undefined

// Bound the decoded PCM footprint. Long clips, containers and unsupported
// codecs use the worker's streamed low-rate waveform analysis instead.
async function fastWave(file: File) {
  if (
    file.size > 16 * 1024 ** 2 ||
    !(/\.(wav|mp3|ogg|aac|m4a|flac)$/i.test(file.name) || file.type.startsWith('audio/'))
  )
    return
  const url = URL.createObjectURL(file)
  const audio = new Audio()
  try {
    const duration = await new Promise<number>((resolve) => {
      const timeout = setTimeout(() => resolve(0), 1200)
      audio.onloadedmetadata = audio.onerror = () => {
        clearTimeout(timeout)
        resolve(audio.duration)
      }
      audio.preload = 'metadata'
      audio.src = url
    })
    if (!Number.isFinite(duration) || duration < 0.1 || duration > 300) return
    const decoder = new OfflineAudioContext(1, 1, 16000)
    const decoded = await decoder.decodeAudioData(await file.arrayBuffer())
    if (decoded.duration < 0.1) return
    const peaks = new Array(Math.min(120000, Math.max(1500, Math.ceil(decoded.duration * 100)))).fill(0)
    for (let c = 0; c < decoded.numberOfChannels; c++) {
      const signal = decoded.getChannelData(c)
      for (let i = 0; i < signal.length; i++) {
        const n = Math.floor((i * peaks.length) / signal.length)
        peaks[n] = Math.max(peaks[n], Math.abs(signal[i]))
      }
    }
    return { peaks, duration: Math.floor(decoded.duration * 10) / 10 }
  } finally {
    audio.removeAttribute('src')
    audio.load()
    URL.revokeObjectURL(url)
  }
}
async function stage(file: File) {
  const ff = engine ?? new FFmpeg()
  if (!ff.loaded) {
    const parts = await Promise.all(
      [1, 2].map(async (n) => {
        const r = await fetch('/part' + n + '.bin')
        if (!r.ok) throw Error('편집 엔진 다운로드 실패')
        return r.blob()
      }),
    )
    const wasmURL = URL.createObjectURL(new Blob(parts, { type: 'application/wasm' }))
    try {
      await ff.load({ coreURL: location.origin + '/engine.js', wasmURL })
    } finally {
      URL.revokeObjectURL(wasmURL)
    }
    engine = ff
  }
  await ff.writeFile('next', new Uint8Array(await file.arrayBuffer()))
  return ff
}

export async function analyze(file: File) {
  if (file.size > limit) throw Error('128MB 이하의 파일을 선택하세요.')
  const fast = await fastWave(file).catch(() => undefined)
  if (fast) return fast
  const ff = await stage(file)
  try {
    const result = await ff.exec([
      '-i',
      'next',
      '-map',
      '0:a:0',
      '-vn',
      '-t',
      '14400',
      '-af',
      'aeval=abs(val(0))',
      '-ac',
      '1',
      '-ar',
      '1000',
      '-f',
      's16le',
      'pcm',
    ])
    if (result) throw Error('오디오 트랙을 읽을 수 없습니다. MP3·WAV·MP4 파일을 확인하세요.')
    const bytes = (await ff.readFile('pcm')) as Uint8Array
    const samples = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
    const duration = Math.floor(samples.length / 100) / 10
    if (duration < 0.1 || duration >= 14400) throw Error('0.1초 이상 4시간 미만의 원본을 선택하세요.')
    const peaks = new Array(Math.min(120000, Math.max(1500, Math.ceil(duration * 100)))).fill(0)
    for (let i = 0; i < samples.length; i++) {
      const x = Math.floor((i * peaks.length) / samples.length)
      peaks[x] = Math.max(peaks[x], Math.abs(samples[i]))
    }
    await ff.rename('next', 'input')
    loadedFile = file
    return { duration, peaks }
  } finally {
    await ff.deleteFile('pcm').catch(() => {})
    await ff.deleteFile('next').catch(() => {})
  }
}
export async function encode(
  file: File,
  a: number,
  b: number,
  fi: number,
  fo: number,
  volume: number,
  normalize: boolean,
) {
  if (loadedFile !== file) {
    const staged = await stage(file)
    await staged.rename('next', 'input')
    loadedFile = file
  }
  const ff = engine!
  const len = b - a,
    scale = Math.min(1, len / (fi + fo || 1))
  const filters = ['asetpts=PTS-STARTPTS']
  if (normalize) filters.push('loudnorm=I=-16:TP=-1.5:LRA=11')
  filters.push('volume=' + volume / 100)
  if (fi) filters.push('afade=t=in:d=' + fi * scale)
  if (fo) filters.push('afade=t=out:st=' + Math.max(0, len - fo * scale) + ':d=' + fo * scale)
  try {
    const result = await ff.exec([
      '-ss',
      String(a),
      '-i',
      'input',
      '-map',
      '0:a:0',
      '-vn',
      '-map_metadata',
      '-1',
      '-af',
      'atrim=duration=' + len + ',' + filters.join(','),
      '-ac',
      '2',
      '-ar',
      '44100',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '192k',
      'out.mp3',
    ])
    if (result) throw Error('변환 실패 · 구간을 줄여 다시 시도하세요.')
    const bytes = (await ff.readFile('out.mp3')) as Uint8Array<ArrayBuffer>
    return new Blob([bytes], { type: 'audio/mpeg' })
  } finally {
    await ff.deleteFile('out.mp3').catch(() => {})
  }
}
