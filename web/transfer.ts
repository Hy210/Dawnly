import QRCode from 'qrcode'
export const qr=(url:string)=>QRCode.toDataURL(url,{width:400,margin:3})
const b64=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes))
export async function send(blob:Blob,secret:string){
 if(blob.size>24*1024**2-28)throw Error('QR 전송은 24MB 미만의 MP3만 지원합니다.')
 const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt'])
 const iv=crypto.getRandomValues(new Uint8Array(12))
 const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,await blob.arrayBuffer())
 const response=await fetch('/api/send',{method:'POST',headers:secret?{Authorization:'Bearer '+secret}:{},body:new Blob([iv,data])})
 if(response.status===503)throw Error('아직 서버에 전송 비밀번호가 설정되지 않았습니다.')
 if(response.status===403)throw Error('전송 비밀번호를 확인하세요.')
 if(!response.ok)throw Error('전송 실패 · 네트워크 또는 무료 한도를 확인하세요.')
 const {id}=await response.json()
 const raw=await crypto.subtle.exportKey('raw',key)
 return qr(location.origin+'/#get='+id+'.'+b64(new Uint8Array(raw)))
}
export async function receive(token:string){
 const [id,encoded]=token.split('.')
 if(!/^[a-f0-9-]{36}$/.test(id))throw Error('잘못된 전송 링크입니다.')
 const r=await fetch('/api/get/'+id)
 if(!r.ok)throw Error('파일을 찾지 못했습니다. 1분 후 새로고침하거나 10분이 지났다면 QR을 다시 만드세요.')
 const bytes=await r.arrayBuffer()
 const key=await crypto.subtle.importKey('raw',Uint8Array.from(atob(encoded),x=>x.charCodeAt(0)),'AES-GCM',false,['decrypt'])
 const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},key,bytes.slice(12))
 return new Blob([plain],{type:'audio/mpeg'})
}
