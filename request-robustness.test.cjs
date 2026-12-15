const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {settings,fixture,NOW}=require('./weather.test.cjs');

// responses: array of {error} | {status, body} consumed in order (last repeats)
async function run(store,responses,argument='preview=1'){
 const notices=[],requests=[];
 class Clock extends Date{constructor(...a){super(...(a.length?a:[NOW]));}static now(){return NOW;}}
 let complete;const finished=new Promise(r=>complete=r);
 let i=0;
 vm.runInNewContext(fs.readFileSync('caiyun-weather-v2.js','utf8'),{
  Date:Clock,$argument:argument,$loon:{},
  $persistentStore:{read:k=>store[k],write:(v,k)=>(store[k]=v,true)},
  $httpClient:{get:(o,cb)=>{requests.push(o);const r=responses[Math.min(i++,responses.length-1)];
    if(r.error)cb(r.error);else cb(null,{status:r.status??200},typeof r.body==='string'?r.body:JSON.stringify(r.body));}},
  $notification:{post:(...a)=>notices.push(a)},$done:complete,console:{log:()=>{}},setTimeout,clearTimeout
 });await finished;
 return {notices,requests,text:notices.flat().join('\n')};
}
const budget=s=>JSON.parse(s.caiyun_budget_v1);
const store=(location,token)=>({caiyun:JSON.stringify({location,token:{caiyun:token}})});

test('token and coordinates are stripped of whitespace/quotes before URL building',async()=>{
 const s=store({latitude:' "25.053"\n',longitude:" '102.655' "},'  "abc/def ghi"\n');
 const r=await run(s,[{body:fixture()}]);
 assert.equal(r.requests.length,1);
 assert.equal(r.requests[0].url,
  'https://api.caiyunapp.com/v2.6/abc%2Fdefghi/102.655,25.053/weather?lang=zh_CN&dailystart=0&hourlysteps=24&dailysteps=3&alert=true');
 assert.doesNotMatch(r.text,/天气查询失败/);
});

test('request headers are the simplified gateway-friendly set',async()=>{
 const r=await run(settings(),[{body:fixture()}]);
 const h=r.requests[0].headers;
 assert.equal(h['Cache-Control'],'no-cache');
 assert.equal(h.Pragma,undefined);
 assert.equal(h.Accept,'application/json');
 assert.match(h['User-Agent'],/Mozilla\/5\.0 \(iPhone/);
});

test('non-JSON HTTP 400 retries once with minimal request and notes degradation',async()=>{
 const s=settings();
 const r=await run(s,[{status:400,body:'Bad Request'},{body:fixture()}]);
 assert.equal(r.requests.length,2);
 assert.match(r.requests[0].url,/alert=true/);
 assert.match(r.requests[1].url,/\/weather\?lang=zh_CN$/);
 assert.doesNotMatch(r.requests[1].url,/alert|dailysteps|hourlysteps/);
 assert.doesNotMatch(r.text,/天气查询失败/);
 assert.match(r.text,/已降级为最小请求/);
 assert.equal(budget(s).attempts,2);
 assert.equal(budget(s).day.preview,2);
});

test('minimal request also 400 non-JSON is called out in the diagnosis',async()=>{
 const s=settings();
 const r=await run(s,[{status:400,body:'Bad Request'}]);
 assert.equal(r.requests.length,2);
 assert.match(r.text,/失败类别：响应解析失败（非JSON，HTTP 400）/);
 assert.match(r.text,/最小请求也返回HTTP 400非JSON/);
 assert.doesNotMatch(r.text,/Bad Request/);
 assert.equal(budget(s).attempts,2);
});

test('JSON HTTP 400 (invalid token) does not degraded-retry',async()=>{
 const r=await run(settings(),[{status:400,body:{status:'failed',error:'token is invalid'}}]);
 assert.equal(r.requests.length,1);
 assert.match(r.text,/失败类别：认证失败（Token无效或已停用）/);
});

test('non-numeric coordinates never reach the network',async()=>{
 const r=await run(store({latitude:'25.053abc',longitude:'102.655'},'fixture-token'),[{body:fixture()}]);
 assert.equal(r.requests.length,0);
 assert.match(r.text,/失败类别：位置缺失或经纬度无效/);
});

test('blank token is an auth failure without requests',async()=>{
 const r=await run(store({latitude:'25.053',longitude:'102.655'},'  "\n" '),[{body:fixture()}]);
 assert.equal(r.requests.length,0);
 assert.match(r.text,/失败类别：认证失败（未填写彩云Token）/);
});
