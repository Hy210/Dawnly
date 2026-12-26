// A local surf sound effect and its measured amplitude envelope.
export function surf(){
 const rate=16000, seconds=40, samples=rate*seconds
 const bytes=new Uint8Array(44+samples*2),view=new DataView(bytes.buffer)
 const put=(i,s)=>bytes.set(new TextEncoder().encode(s),i)
 put(0,'RIFF');put(8,'WAVEfmt ');put(36,'data')
 for(const [i,n] of [[4,bytes.length-8],[16,16],[24,rate],[28,rate*2],[40,samples*2]])view.setUint32(i,n,true)
 for(const [i,n] of [[20,1],[22,1],[32,2],[34,16]])view.setUint16(i,n,true)
 let state=13821,bass=0,foam=0,swell=0,wind=0
 const random=()=>((state=Math.imul(16807,state)>>>0)/2147483648-1)
 const peaks=new Array(1800).fill(0)
 for(let i=0;i<samples;i++){
  const t=i/rate,noise=random()
  if(i%350===0)wind=random()
  bass+=.045*(noise-bass)
  foam+=.39*(noise-foam)
  swell+=.0025*(wind-swell)
  const level=.08+.75*(.5+.5*Math.sin(t*1.23+Math.cos(.89*t)))**2+.23*(.5+.5*Math.sin(t*3.15))**3
  const wave=(bass*1.4+foam*level*.27)*(.72+swell*.36)*level
  const value=Math.max(-1,Math.min(1,wave))
  view.setInt16(44+i*2,value*32000,true)
  const j=Math.floor(i*peaks.length/samples)
  peaks[j]=Math.max(peaks[j],Math.abs(value))
 }
 return {file:new File([bytes],'새벽 파도.wav'),duration:seconds,peaks}
}
