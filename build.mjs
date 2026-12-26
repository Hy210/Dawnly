import {readFileSync as read,writeFileSync as write,cpSync} from 'node:fs'
import {build} from 'vite'
import {createHash} from 'node:crypto'
cpSync('pwa','public',{recursive:true})
cpSync('web/LICENSE-lucide.txt','public/LICENSE-lucide.txt')
write('index.html',read('web/index.html','utf8').replace("{% include 'icons.html' %}",()=>read('web/icons.html','utf8')))
for(const pkg of ['@ffmpeg/core','@ffmpeg/ffmpeg','qrcode','idb-keyval']){
 const file='node_modules/'+pkg+'/'+(pkg==='idb-keyval'?'LICENCE':pkg==='qrcode'?'license':'LICENSE')
 cpSync(file,'public/LICENSE-'+pkg.split('/').pop()+'.txt')
}
const core='node_modules/@ffmpeg/core/dist/esm/ffmpeg-core'
cpSync(core+'.js','public/engine.js')
const bytes=read(core+'.wasm')
const half=Math.ceil(bytes.length/2)
write('public/part1.bin',bytes.subarray(0,half))
write('public/part2.bin',bytes.subarray(half))
const {output}=await build({build:{outDir:'site',target:'es2022'}})
const urls=['/','/manifest.webmanifest','/192.png','/512.png','/engine.js','/part1.bin','/part2.bin',...output.filter(x=>x.fileName!=='index.html').map(x=>'/'+x.fileName)]
const sw=read('pwa/sw.js','utf8')
const version=createHash('sha256').update(sw)
for(const url of urls)version.update(read('site'+(url==='/'?'/index.html':url)))
write('site/sw.js',sw.replace('PRECACHE',JSON.stringify(urls)).replace('VERSION',version.digest('hex').slice(0,12)))
