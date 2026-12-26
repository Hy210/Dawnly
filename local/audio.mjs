import { once } from 'node:events'
import { createServer } from 'node:http'
import { execFile, spawn } from 'node:child_process'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'

const limit = 128 * 1024 ** 2
const origins = new Set(['http://127.0.0.1:8790', 'http://localhost:8790'])
const types = { m4a: 'audio/mp4', webm: 'audio/webm' }

function terminate(child) {
  if (!child.pid || child.exitCode !== null) return
  // The Windows launcher can have a separate worker process.
  if (process.platform === 'win32')
    execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true },
      (error) => { if (error) child.kill() })
  else child.kill('SIGKILL')
}

function download(id, cwd, signal, launch) {
  const args = [
    '--ignore-config', '--no-playlist', '--no-cache-dir', '--no-progress', '--no-simulate',
    '--encoding', 'utf-8', '--socket-timeout', '15', '--retries', '2',
    '--match-filter', '!is_live & duration < 14400',
    '--max-filesize', String(limit), '--no-write-thumbnail', '--fixup', 'never',
    '-f', 'ba[ext=webm][protocol=https]/ba[ext=m4a][protocol=https]',
    '-o', 'source.%(ext)s', '--print', 'after_move:{"title":%(title)j,"ext":%(ext)j}',
    '--', 'https://www.youtube.com/watch?v=' + id,
  ]
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const child = launch('yt-dlp', args, { cwd, windowsHide: true, stdio: ['ignore','pipe','pipe'] })
    let output = '', diagnostic = ''
    const cancel = () => terminate(child)
    signal.addEventListener('abort', cancel, { once: true })
    child.stdout.setEncoding('utf8').on('data', chunk => { output = (output + chunk).slice(-8192) })
    child.stderr.setEncoding('utf8').on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-4096) })
    child.once('error', reject)
    child.once('close', code => {
      signal.removeEventListener('abort', cancel)
      if (signal.aborted) return reject(signal.reason)
      if (/max-filesize|larger than|max file size/i.test(diagnostic + output))
        return reject(new Error('size'))
      if (/sign in|private video|members.only|not available|403 forbidden/i.test(diagnostic))
        return reject(new Error('restricted'))
      if (code !== 0 || !output.trim()) return reject(new Error('unavailable'))
      try {
        const info = JSON.parse(output.trim())
        if (!Object.hasOwn(types, info.ext) || typeof info.title !== 'string') throw Error()
        resolve(info)
      } catch { reject(new Error('unavailable')) }
    })
  })
}

export function audioServer(launch = spawn) {
  let busy = false
  return createServer(async (req, res) => {
    const origin = req.headers.origin
    const fail = (status, error) => {
      if (!res.destroyed && !res.headersSent) res.writeHead(status).end(error)
    }
    if (!origins.has(origin) || req.headers.host !== '127.0.0.1:' + req.socket.localPort)
      return fail(403, 'origin')
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Access-Control-Expose-Headers', 'X-Title')
    res.setHeader('Cache-Control', 'no-store')
    if (req.method === 'GET' && req.url === '/ready') return res.end('Dawnly')
    const id = req.url.match(/^\/audio\/([a-zA-Z0-9_-]{11})$/)?.[1]
    if (!id) return fail(400, 'id')
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'POST')
      res.setHeader('Access-Control-Allow-Headers', 'X-Dawnly')
      return res.writeHead(204).end()
    }
    if (req.method !== 'POST' || req.headers['x-dawnly'] !== '1') return fail(403, 'request')
    if (busy) return fail(409, 'busy')
    busy = true
    const abort = new AbortController()
    const timeout = setTimeout(() => abort.abort(Error('timeout')), 300000)
    res.once('close', () => { if (!res.writableFinished) abort.abort() })
    let dir
    try {
      dir = await mkdtemp(join(tmpdir(), 'dawnly-audio-'))
      const { title, ext } = await download(id, dir, abort.signal, launch)
      const path = join(dir, 'source.' + ext)
      const { size } = await stat(path)
      if (size > limit) return fail(413, 'size')
      if (!size) return fail(422, 'unavailable')
      res.writeHead(200, {
        'Content-Type': types[ext], 'Content-Length': size,
        'X-Title': encodeURIComponent(Array.from(title).slice(0, 120).join('')),
      })
      await pipeline(createReadStream(path), res, { signal: abort.signal })
    } catch (error) {
      if (error.code === 'ENOENT' && error.syscall?.startsWith('spawn')) fail(503, 'missing')
      else if (error.message === 'timeout') fail(504, 'timeout')
      else if (error.message === 'size') fail(413, 'size')
      else fail(422, error.message === 'restricted' ? 'restricted' : 'unavailable')
    } finally {
      clearTimeout(timeout)
      if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 })
        .catch(() => console.warn('Dawnly 임시 폴더 정리 실패', dir))
      busy = false
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const local = 'http://127.0.0.1:8790'
  const dev = process.argv.includes('--dev')
  const ready = await fetch('http://127.0.0.1:8793/ready', {
    headers: { Origin: local }, signal: AbortSignal.timeout(1200), redirect: 'error',
  }).then(r => r.text()).catch(() => '')
  let server
  if (ready !== 'Dawnly') {
    server = audioServer()
    server.listen(8793, '127.0.0.1')
    await once(server, 'listening')
  }
  console.log('Dawnly 음원 가져오기 준비 완료 · 127.0.0.1:8793')
  if (dev) {
    const running = await fetch(local, { signal: AbortSignal.timeout(1500), redirect: 'error' })
      .then(r => r.text()).catch(() => '')
    if (running.includes('id="importBar"')) {
      console.log('실행 중인 Dawnly · ' + local)
    } else {
      const { unstable_dev } = await import('wrangler')
      const app = await unstable_dev('worker.ts', { config: 'wrangler.jsonc', local: true,
        port: 8790, ip: '127.0.0.1', experimental: { disableExperimentalWarning: true } })
      console.log('Dawnly · ' + local)
      await app.waitUntilExit()
      server?.close()
    }
  }
}
