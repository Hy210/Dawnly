interface Env {
  TRANSFERS: {
    put(key:string, data:ArrayBuffer, options:{expirationTtl:number}):Promise<void>
    get(key:string,format:'arrayBuffer'):Promise<ArrayBuffer|null>
  }
  TRANSFER_SECRET?:string
}
export default {
 async fetch(req:Request,env:Env){
  const url=new URL(req.url)
  const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
  const error=(status:number)=>new Response(null,{status,headers})
  if(url.pathname==='/api/send'&&req.method==='POST'){
   if(!env.TRANSFER_SECRET)return error(503)
   if(req.headers.get('Origin')!==url.origin)return error(403)
   const supplied=req.headers.get('Authorization')
   const device=req.headers.get('Cookie')?.match(/(?:^|;\s*)dawnly=([a-f0-9-]{36})(?:;|$)/)?.[1]
   if(supplied){
    if(supplied!=='Bearer '+env.TRANSFER_SECRET)return error(403)
   }else if(!device||!await env.TRANSFERS.get('device:'+device,'arrayBuffer'))return error(403)
   const size=Number(req.headers.get('Content-Length'))
   if(!size||size>24*1024**2)return error(413)
   const id=crypto.randomUUID()
   await env.TRANSFERS.put(id,await req.arrayBuffer(),{expirationTtl:600})
   const response=Response.json({id},{headers})
   if(supplied){
    const token=crypto.randomUUID()
    await env.TRANSFERS.put('device:'+token,new Uint8Array([1]).buffer,{expirationTtl:2592000})
    const secure=url.protocol==='https:'?'; Secure':''
    response.headers.set('Set-Cookie','dawnly='+token+'; Path=/api/send; HttpOnly; SameSite=Strict; Max-Age=2592000'+secure)
   }
   return response
  }
  const match=url.pathname.match(/^\/api\/get\/([a-f0-9-]{36})$/)
  if(req.method==='GET'&&match){
   const bytes=await env.TRANSFERS.get(match[1],'arrayBuffer')
   return bytes?new Response(bytes,{headers}):error(404)
  }
  return error(404)
 }
}
