#!/usr/bin/env node
// selftest.mjs —— 本地 API 回归自测：node web/tts-api/selftest.mjs [baseURL]
// 默认测同机 8137(绿豆)/8080(芝麻) 若未启动可传单个 baseURL。
const args = process.argv.slice(2);
const bases = args.length ? [['custom', args[0]]] : [['lvdou','http://127.0.0.1:8137'],['zhima','http://127.0.0.1:8080']];
const isWav = (b) => b.length > 44 && b.slice(0,4).toString('ascii')==='RIFF' && b.slice(8,12).toString('ascii')==='WAVE';
let pass=0, fail=0; const ok=(c,m)=>{c?pass++:(fail++,console.log('  ❌ '+m));};
async function text(base, u){ return fetch(base+u); }
for (const [name, base] of bases) {
  console.log(`\n===== ${name} (${base}) =====`);
  const base_ = base.replace(/\/+$/,'');
  try {
    let r = await fetch(base_+'/?format=json'); let j = await r.json();
    ok(r.status===200 && j.engine_sample_rate===24000, 'overview ?format=json');
    r = await fetch(base_+'/health'); j = await r.json(); ok(j.status==='ok','health');
    r = await fetch(base_+'/v1/voices'); j = await r.json(); ok(j.object==='list'&&j.data.length>0,'voices');
    r = await fetch(base_+'/v1/audio/speech',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({input:'你好世界测试',voice:'alloy',response_format:'wav'})});
    ok(r.status===200 && isWav(Buffer.from(await r.arrayBuffer())),'openai wav');
    r = await fetch(base_+'/v1/text:synthesize',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({input:{text:'谷歌'},audioConfig:{audioEncoding:'LINEAR16'}})});
    j = await r.json(); ok(isWav(Buffer.from(j.audioContent,'base64')),'google base64->wav');
    r = await fetch(base_+'/cognitiveservices/v1',{method:'POST',headers:{'Content-Type':'application/ssml+xml','X-Microsoft-OutputFormat':'riff-24khz-16bit-mono-pcm'},body:'<speak><voice name="x">微软</voice></speak>'});
    ok(isWav(Buffer.from(await r.arrayBuffer())),'azure riff->wav');
    r = await fetch(base_+'/api/tts?text='+encodeURIComponent('通用')+'&format=wav'); ok(isWav(Buffer.from(await r.arrayBuffer())),'edge GET');
    r = await fetch(base_+'/nope'); ok(r.status===404,'404');
    // 并发
    const rr = await Promise.all([0,1,2,3,4,5].map(i=>fetch(base_+'/v1/audio/speech',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({input:'并发'+i,response_format:'wav'})}).then(x=>x.arrayBuffer()).then(b=>Buffer.from(b))));
    ok(rr.every(isWav),'并发6请求合法WAV');
  } catch(e){ ok(false,'异常 '+ (e.message||e)); }
}
console.log(`\n==== 自测: ${pass} 通过, ${fail} 失败 ====`);
process.exit(fail?1:0);
