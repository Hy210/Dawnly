const name='dawnly-VERSION', urls=PRECACHE
self.addEventListener('install',e=>e.waitUntil(caches.open(name).then(cache=>cache.addAll(urls))))
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const k of await caches.keys())if(k.startsWith('dawnly-')&&k!==name)await caches.delete(k)
 await self.clients.claim()
})()))
async function receive(req){
 const form=await req.formData(),file=form.get('media')
 const id=crypto.randomUUID(), url=new URL('/',self.location)
 if(file instanceof File&&file.size){
  if(file.size>128*1024**2)url.hash='large'
  else{
   const cache=await caches.open('incoming')
   await cache.put('/incoming/'+id,new Response(file,{headers:{'X-Name':encodeURIComponent(file.name)}}))
   url.hash='incoming='+id
  }
 }else url.hash='url='+encodeURIComponent(form.get('url')||form.get('text')||'')
 return Response.redirect(url,303)
}
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url)
 if(u.origin!==self.location.origin)return
 if(u.pathname==='/receive'&&e.request.method==='POST')return e.respondWith(receive(e.request))
 if(e.request.method==='GET'&&urls.includes(u.pathname))
 e.respondWith(caches.open(name).then(async c=>await c.match(u.pathname)||fetch(e.request)))
})
