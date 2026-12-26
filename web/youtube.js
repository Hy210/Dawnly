export const localImport = ['http://127.0.0.1:8790', 'http://localhost:8790'].includes(location.origin)
const errors = {
  busy: '다른 음원을 가져오는 중입니다. 잠시 후 다시 시도하세요.',
  restricted: '접근이 제한된 영상입니다. 보유한 원본 파일을 열어 주세요.',
  size: '128MB 이하의 음원을 선택하세요.',
  timeout: '가져오기가 5분을 초과했습니다. 더 짧은 영상을 선택하세요.',
  missing: 'PC에서 yt-dlp를 찾지 못했습니다. 설치 후 서버를 다시 시작하세요.',
}

export async function youtubeAudio(id, signal) {
  const response = await fetch('http://127.0.0.1:8793/audio/' + id, {
    method: 'POST', headers: { 'X-Dawnly': '1' }, credentials: 'omit',
    redirect: 'error', referrerPolicy: 'no-referrer', signal,
  }).catch(() => { throw Error('PC 음원 서버에 연결할 수 없습니다. npm run audio로 시작하세요.') })
  if (!response.ok)
    throw Error(errors[await response.text()] || '오디오를 가져오지 못했습니다. 공개 상태와 길이(4시간 미만), yt-dlp 버전을 확인하세요.')
  const type = response.headers.get('Content-Type')
  const size = Number(response.headers.get('Content-Length'))
  if (!['audio/mp4', 'audio/webm'].includes(type) || !size || size > 128 * 1024 ** 2)
    throw Error('음원 형식이나 크기를 확인하세요.')
  const title = decodeURIComponent(response.headers.get('X-Title') || id)
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || id
  const blob = await response.blob()
  if (blob.size !== size) throw Error('음원 수신 중 연결이 끊어졌습니다.')
  return new File([blob], title + (type === 'audio/mp4' ? '.m4a' : '.webm'), { type })
}
