const $ = (id) => document.getElementById(id)
let current = { fi: 2, fo: 2, volume: 100 }
export function mountMixer(onAdjust) {
  const defaults = { ...current }
  const update = () => {
    for (const id in defaults) {
      const slider = $(id)
      slider.style.setProperty('--amount', (slider.value / slider.max) * 100 + '%')
      $(id + 'Value').textContent =
        Number(slider.value).toFixed(id === 'volume' ? 0 : 1) + (id === 'volume' ? '%' : '초')
      slider.setAttribute('aria-valuetext', $(id + 'Value').textContent)
    }
    current = { fi: +$('fi').value, fo: +$('fo').value, volume: +$('volume').value }
    $('summary').textContent =
      '인 ' +
      $('fiValue').textContent +
      '  ·  아웃 ' +
      $('foValue').textContent +
      '  ·  ' +
      $('volumeValue').textContent +
      ($('normalize').checked ? '  ·  정규화' : '')
    onAdjust()
  }
  document.querySelector('.options').oninput = update
  $('clearMix').onclick = () => {
    for (const id in defaults) $(id).value = defaults[id]
    $('normalize').checked = false
    update()
  }
  for (const id in defaults) {
    $(id).ondblclick = () => {
      $(id).value = defaults[id]
      update()
    }
  }
  update()
}
export function mix() {
  return current
}
export function envelope(length) {
  const { fi, fo } = mix()
  const scale = 100 / Math.max(length, fi + fo)
  $('fadeNote').hidden = fi + fo <= length
  if (fi + fo > length)
    $('fadeNote').textContent =
      '선택한 구간에 맞춰 페이드 인 ' +
      ((fi * length) / (fi + fo)).toFixed(2) +
      '초, 아웃 ' +
      ((fo * length) / (fi + fo)).toFixed(2) +
      '초로 적용됩니다.'
  $('envelope').setAttribute('points', '0,100 ' + fi * scale + ',0 ' + (100 - fo * scale) + ',0 100,100')
}
