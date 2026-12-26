const { unstable_dev } = require('wrangler')
const { chromium } = require('playwright')
const fs = require('node:fs'),
  assert = require('node:assert/strict'),
  crypto = require('node:crypto')
const key = crypto.randomUUID()
const wav = Buffer.alloc(44 + 16000 * 18)
wav.write('RIFF')
wav.writeUInt32LE(wav.length - 8, 4)
wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20)
wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(8000, 24)
wav.writeUInt32LE(16000, 28)
wav.writeUInt16LE(2, 32)
wav.writeUInt16LE(16, 34)
wav.write('data', 36)
wav.writeUInt32LE(wav.length - 44, 40)
for (let i = 44; i < wav.length; i += 2) wav.writeInt16LE(Math.round(9000 * Math.sin(i * 0.15)), i)
async function main() {
  const server = await unstable_dev('worker.ts', {
    config: 'wrangler.jsonc',
    local: true,
    port: 8791,
    vars: { TRANSFER_SECRET: key },
    experimental: { disableExperimentalWarning: true },
  })
  let browser, p
  try {
    browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
    p = await browser.newPage({ viewport: { width: 390, height: 844 } })
    p.setDefaultTimeout(12000)
    p.on('pageerror', (e) => console.error(e))
    p.on('console', (e) => {
      if (e.type() === 'error') console.log(e.text().slice(0, 180))
    })
    const url = 'http://127.0.0.1:8791/'
    await p.goto(url)
    await p.waitForSelector('#browse')
    await p.evaluate(async () => {
      await navigator.serviceWorker.ready
    })
    for (const width of [390, 1366]) {
      await p.setViewportSize({ width, height: 850 })
      await p.evaluate(() => document.fonts.ready)
      await p.screenshot({ path: width === 390 ? 'mobile.png' : 'desktop.png', fullPage: true })
    }
    const wave = await p.locator('#track').boundingBox()
    const mid = wave.y + wave.height / 2
    const range = () => p.locator('.clock input').evaluateAll((els) => els.map((e) => e.value))
    const originalRange = await range()
    const x = wave.x + wave.width / 8 + 10
    await p.mouse.click(x, mid)
    assert.deepEqual(await range(), originalRange)
    await p.mouse.click(wave.x + 4, mid)
    assert.deepEqual(await range(), originalRange)
    assert.equal(await p.locator('#progress').evaluate((el) => el.value.slice(0, 5)), '00:00')
    await p.mouse.move(x, mid)
    await p.mouse.down()
    await p.mouse.move(x + wave.width * 0.05, mid, { steps: 4 })
    await p.mouse.up()
    assert.equal((await range())[0], '00:07.0')
    await p.click('#undo')
    const move = await p.locator('#moveRange').boundingBox()
    await p.mouse.move(move.x + move.width / 2, move.y + 10)
    await p.mouse.down()
    await p.mouse.move(move.x + move.width / 2 + wave.width / 20, move.y + 10)
    await p.mouse.up()
    assert.deepEqual(await range(), ['00:07.0', '00:37.0', '00:30.0'])
    await p.click('#undo')
    await p.mouse.click(wave.x + wave.width * 0.25, mid)
    await p.click('#setStart')
    assert.equal((await range())[0], '00:10.0')
    await p.click('#zoomIn')
    assert.equal(await p.innerText('#zoomReset'), '2×')
    await p.click('#zoomReset')
    await p.click('#undo')
    assert.deepEqual(await range(), originalRange)
    console.log('PASS · no handle jumps, outside seek, drag offset, move, markers, zoom')
    await p.click('#play')
    await p.waitForSelector('#play use[href="#ico-pause"]', { state: 'attached' })
    await p.click('#play')
    await p.waitForFunction(() => document.querySelector('#sourceLabel').textContent.includes('새벽'))
    await p.click('summary')
    await p.screenshot({ path: 'editor.png', fullPage: true })
    await p.setViewportSize({ width: 390, height: 844 })
    await p.screenshot({ path: 'edit-mobile.png', fullPage: true })
    const start = p.getByLabel('시작', { exact: true })
    const inc = p.getByLabel('시작 증가')
    const read = () => start.inputValue()
    await inc.click()
    assert.equal(await read(), '00:05.1')
    await p.click('#play')
    await p.waitForSelector('#play use[href="#ico-pause"]', { state: 'attached' })
    const box = await inc.boundingBox()
    await p.mouse.move(box.x + 15, box.y + 15)
    await p.mouse.down()
    await p.waitForTimeout(1850)
    await p.mouse.up()
    const after = await read()
    assert(parseFloat(after.split(':')[1]) > 7.2)
    await p.waitForTimeout(200)
    assert.equal(await read(), after)
    const playing = async () => assert.equal(await p.getAttribute('#play', 'aria-label'), '일시정지')
    await playing()
    await p.click('#undo')
    assert.equal(await read(), '00:05.1')
    await p.click('#redo')
    assert.equal(await read(), after)
    await playing()
    await p.locator('#volume').press('ArrowLeft')
    assert.equal(await p.innerText('#volumeValue'), '99%')
    await playing()
    await p.click('#clearMix')
    assert.equal(await p.innerText('#volumeValue'), '100%')
    await p.click('summary')
    const track = await p.locator('#track').boundingBox()
    await p.mouse.click(track.x + track.width * 0.75, track.y + 35)
    await p.waitForTimeout(100)
    assert((await p.locator('#progress').evaluate((e) => e.value)).startsWith('00:30'))
    await p.getByText('10초', { exact: true }).click()
    await p.waitForTimeout(130)
    await playing()
    assert(!(await p.locator('#progress').evaluate((e) => e.value)).startsWith('00:30'))
    await p.uncheck('#keep')
    await inc.click()
    assert.equal(await p.getAttribute('#play', 'aria-label'), '재생')
    await p.reload()
    assert.equal(await p.isChecked('#keep'), false)
    await p.check('#keep')
    console.log('PASS · hold, live range, seek, mixer, stop and preference')
    await p.setInputFiles('#file', { name: '테스트.wav', mimeType: 'audio/wav', buffer: wav })
    await p.waitForFunction(() => document.querySelector('#sourceLabel').textContent.includes('테스트'))
    await p.getByLabel('시작', { exact: true }).fill('2.5')
    await p.getByLabel('시작', { exact: true }).press('Enter')
    await p.getByText('10초', { exact: true }).click()
    await p.click('summary')
    await p.check('#normalize')
    await p.click('#play')
    await p.waitForSelector('#play use[href="#ico-pause"]', { state: 'attached' })
    await p.click('#play')
    await p.click('#save')
    await p.waitForSelector('dialog audio')
    await p.waitForFunction(() => Math.abs(document.querySelector('dialog audio').duration - 10) < 0.2)
    const download = p.waitForEvent('download')
    await p.click('dialog a')
    await (await download).saveAs('check.mp3')
    assert.equal(
      await p.evaluate(async () => (await fetch('/api/send', { method: 'POST', body: 'blocked' })).status),
      403,
    )
    await p.click('dialog summary')
    await p.fill('dialog input', key)
    await p.click('dialog details button')
    await p.waitForSelector('dialog img')
    const link = await p.evaluate(async () => {
      const canvas = document.createElement('canvas'),
        img = document.querySelector('dialog img')
      canvas.width = canvas.height = 400
      canvas.getContext('2d').drawImage(img, 0, 0)
      return Array.from(canvas.getContext('2d').getImageData(0, 0, 400, 400).data)
    })
    const token = require('jsqr')(Uint8ClampedArray.from(link), 400, 400).data
    assert(token.startsWith(url + '#get='))
    const phone = await browser.newPage()
    await phone.goto(token)
    await phone.waitForSelector('dialog audio', { timeout: 5000 })
    assert.equal(
      await p.evaluate(
        async () => (await fetch('/api/send', { method: 'POST', body: 'paired-test' })).status,
      ),
      200,
    )
    assert.equal(
      await phone.evaluate(
        async () => (await fetch('/api/send', { method: 'POST', body: 'blocked' })).status,
      ),
      403,
    )
    const original = await fs.promises.readFile('check.mp3')
    const copy = await phone.evaluate(async () =>
      Array.from(new Uint8Array(await (await fetch(document.querySelector('audio').src)).arrayBuffer())),
    )
    assert(original.equals(Buffer.from(copy)))
    await p.keyboard.press('Escape')
    await p.click('#back')
    await p.route('https://audio.example.org/direct.wav', (r) =>
      r.fulfill({ contentType: 'audio/wav', headers: { 'Access-Control-Allow-Origin': '*' }, body: wav }),
    )
    await p.fill('#url', 'https://audio.example.org/direct.wav')
    await p.click('#load button')
    await p.waitForFunction(() => document.querySelector('#sourceLabel').textContent.includes('direct.wav'))
    await p.click('#back')
    await p.evaluate(() => {
      window.YT = {
        Player: class {
          constructor(id, opts) {
            queueMicrotask(() => opts.events.onError({ data: 150 }))
          }
          destroy() {}
        },
      }
    })
    await p.fill('#url', 'https://www.youtube.com/watch?v=WPNxfUe16MI&list=RDWPNxfUe16MI&start_radio=1')
    await p.click('#load button')
    await p.waitForSelector('#notice a')
    assert((await p.innerText('#notice')).includes('150'))
    await p.evaluate(() => {
      const form = document.createElement('form')
      form.action = '/receive'
      form.method = 'POST'
      form.enctype = 'multipart/form-data'
      form.innerHTML = '<input type="file" name="media">'
      document.body.append(form)
    })
    await p.setInputFiles('[name=media]', { name: 'shared.wav', mimeType: 'audio/wav', buffer: wav })
    await p.evaluate(() => document.querySelector('[name=media]').form.submit())
    await p.waitForEvent('domcontentloaded', { timeout: 1500 }).catch(() => {})
    await p.waitForFunction(() =>
      document.querySelector('#sourceLabel')?.textContent.includes('shared.wav'),
    )
    console.log('PASS · URL, YouTube error, PWA file share')
    const touch = await browser.newPage({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 360, height: 790 },
    })
    await touch.goto(url)
    await touch.waitForSelector('#keep')
    const cdp = await touch.context().newCDPSession(touch)
    const down = async (selector) => {
      const box = await touch.locator(selector).boundingBox()
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
      })
    }
    const lift = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [] })
    await down('[aria-label="길이 감소"]')
    await touch.waitForTimeout(800)
    await lift('touchCancel')
    const held = await touch.getByLabel('길이', { exact: true }).inputValue()
    assert(parseFloat(held.slice(3)) < 29.8)
    await touch.waitForTimeout(250)
    assert.equal(await touch.getByLabel('길이', { exact: true }).inputValue(), held)
    await touch.tap('#undo')
    assert.equal(await touch.getByLabel('길이', { exact: true }).inputValue(), '00:30.0')
    await touch.tap('[aria-label="종료 감소"]')
    assert.equal(await touch.getByLabel('종료', { exact: true }).inputValue(), '00:34.9')
    const bounds = await touch.locator('#track').boundingBox()
    const y = bounds.y + bounds.height / 2
    const points = (l, r) => [l, r].map((v, id) => ({ x: bounds.x + bounds.width * v, y, id }))
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(0.4, 0.6) })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(0.3, 0.7) })
    await lift('touchEnd')
    assert.equal(await touch.innerText('#zoomReset'), '2×')
    assert.equal(await touch.getByLabel('종료', { exact: true }).inputValue(), '00:34.9')
    await touch.tap('#zoomReset')
    await touch.tap('summary')
    for (const width of [320, 360, 390, 600, 768, 1024, 1440]) {
      await touch.setViewportSize({ width, height: 800 })
      assert(
        await touch.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll('.clock input')].every((e) => e.scrollWidth <= e.clientWidth),
        ),
      )
    }
    await touch.close()
    console.log('PASS · touch hold/cancel, undo, mobile & desktop layout')
    await p.context().setOffline(true)
    await p.reload()
    await p.click('#library')
    await p.waitForSelector('#list .item')
    await p.click('#studio')
    await p.setInputFiles('#file', { name: 'offline.wav', mimeType: 'audio/wav', buffer: wav })
    await p.waitForFunction(() => document.querySelector('#sourceLabel').textContent.includes('offline'))
    console.log('PASS · conversion, QR, MP3, offline library & editor')
  } catch (e) {
    console.log((await p?.locator('body').innerText())?.slice(-390))
    throw e
  } finally {
    await browser?.close()
    await server.stop()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
