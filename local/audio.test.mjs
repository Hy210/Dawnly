import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { audioServer } from './audio.mjs'

const origin = 'http://127.0.0.1:8790'
const headers = { Origin: origin, 'X-Dawnly': '1' }
async function listen(t, server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); server.closeAllConnections() })
  return 'http://127.0.0.1:' + server.address().port
}

test('only the local editor can request a single ID', async t => {
  const base = await listen(t, audioServer(() => { throw Error('unexpected launch') }))
  for (const [path, options, status] of [
    ['/audio/12345678901', { method: 'POST', headers: { ...headers, Origin: 'https://example.org' } }, 403],
    ['/audio/12345678901', { method: 'POST', headers: { Origin: origin } }, 403],
    ['/audio/12345678901?list=123', { method: 'POST', headers }, 400],
    ['/audio/too-short', { method: 'POST', headers }, 400],
    ['/audio/12345678901', { headers }, 403],
  ]) assert.equal((await fetch(base + path, options)).status, status)
})

test('local synthetic WebM through yt-dlp, editor and MP3 export', { timeout: 60000 }, async t => {
  const tone = execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','sine=frequency=550:duration=36',
    '-c:a','libopus','-f','webm','pipe:1'])
  const media = await listen(t, createServer((req,res) => {
    res.writeHead(200, { 'Content-Type':'audio/webm', 'Content-Length':tone.length })
    res.end(tone)
  }))
  let canonical, dir, log = ''
  const base = await listen(t, audioServer((command, args, options) => {
    canonical = args.at(-1)
    dir = options.cwd
    if (canonical.endsWith('Private0001'))
      return spawn(process.execPath, ['-e', "console.error('Private video');process.exit(1)"], options)
    if (canonical.endsWith('Waiting0001'))
      return spawn(process.execPath, ['-e', 'setTimeout(()=>{},15000)'], options)
    // Replace only the site lookup with local metadata. No connection to YouTube.
    const info = { id:'Fixture0001', title:'테스트 음원', duration:36, is_live:false,
      extractor:'generic', extractor_key:'Generic', webpage_url:media,
      formats:[{format_id:'1',url:media+'/tone.webm',protocol:'https',ext:'webm',
        acodec:'opus',vcodec:'none',filesize:tone.length}] }
    writeFileSync(join(dir, 'fixture.json'), JSON.stringify(info))
    const child = spawn(command, [...args.slice(0,-2), '--load-info-json','fixture.json'], options)
    child.stderr.on('data', data => { log += data })
    return child
  }))
  const browser = await chromium.launch({ channel:'chrome', args:['--mute-audio'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ serviceWorkers:'block', viewport:{width:360,height:800} })
  page.setDefaultTimeout(12000)
  await page.route(origin + '/**', route => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ path:join('site', path === '/' ? 'index.html' : path) })
  })
  await page.addInitScript(base => {
    const request = window.fetch.bind(window)
    window.fetch = (url, init) => request(typeof url === 'string' ?
      url.replace('http://127.0.0.1:8793/', base + '/') : url, init)
  }, base)
  await page.context().grantPermissions(['local-network-access'], { origin })
  await page.goto(origin)
  async function load(url) {
    await page.fill('#url', url)
    await page.click('#load button')
  }
  await load('https://www.youtube.com/watch?v=Fixture0001&list=RDFixture0001&start_radio=1')
  await page.waitForFunction(() => document.querySelector('#sourceLabel').textContent.includes('테스트') ||
    !document.querySelector('#videoOnly').hidden)
  assert.equal(canonical, 'https://www.youtube.com/watch?v=Fixture0001')
  assert.equal(await page.innerText('#sourceLabel'), '테스트 음원.webm', log + await page.innerText('#importMessage'))
  assert.equal(await page.inputValue('#name'), '테스트 음원')
  await page.click('#fullRange')
  const length = page.getByLabel('길이', { exact:true })
  assert.equal(await length.inputValue(), '00:36.0')
  await page.click('#undo')
  assert.equal(await length.inputValue(), '00:30.0')
  await page.click('#redo')
  await page.click('#play')
  await page.waitForSelector('#play use[href="#ico-pause"]', {state:'attached'})
  await page.click('#play')
  await page.click('#save')
  await page.waitForFunction(() => Math.abs(document.querySelector('dialog audio')?.duration - 36) < .2)
  const download = page.waitForEvent('download')
  await page.click('dialog a')
  const file = await download
  assert.equal(file.suggestedFilename(), '테스트 음원.mp3')
  const probe = execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,bit_rate,duration',
    '-of','json',await file.path()], {encoding:'utf8'})
  const [stream] = JSON.parse(probe).streams
  assert.equal(stream.codec_name,'mp3')
  assert.equal(stream.bit_rate,'192000')
  assert.ok(Math.abs(Number(stream.duration)-36)<.2)
  await page.keyboard.press('Escape')
  assert.ok(!existsSync(dir))
  await load('https://youtu.be/Private0001')
  await page.waitForSelector('#videoOnly')
  assert.match(await page.innerText('#importMessage'),/제한/)
  await load('https://youtube.com/shorts/Waiting0001')
  await page.waitForSelector('#cancelImport')
  for (let n=0; n<50 && !canonical.endsWith('Waiting0001'); n++) await page.waitForTimeout(50)
  assert.ok(canonical.endsWith('Waiting0001'))
  assert.equal((await fetch(base+'/audio/Another0001',{method:'POST',headers})).status,409)
  await page.click('#cancelImport')
  await page.waitForSelector('#importBar',{state:'hidden'})
  for (let n=0; n<60 && existsSync(dir); n++) await page.waitForTimeout(50)
  assert.ok(!existsSync(dir))
  assert.equal(await page.inputValue('#name'), '테스트 음원')
  assert.equal(await length.inputValue(), '00:36.0')
})
