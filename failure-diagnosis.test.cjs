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

test('network timeout retries once, then detailed manual diagnosis without secrets',async()=>{
 const s=settings();
 const r=await run(s,[{error:'GET URL: https://api.caiyunapp.com/v2.6/PRIVATE_TOKEN/0,0/weather exceeds the timeout 12000 ms'}]);
 assert.equal(r.requests.length,2);
 assert.match(r.text,/失败类别：网络超时/);
 assert.match(r.text,/已自动重试1次仍失败/);
 assert.match(r.text,/排查：/);
 assert.doesNotMatch(r.text,/PRIVATE_TOKEN|api\.caiyunapp\.com\/v2\.6/);
 assert.equal(budget(s).attempts,2);
 assert.equal(budget(s).day.preview,2);
});

test('network failure then success on retry shows weather, counts both attempts',async()=>{
 const s=settings();
 const r=await run(s,[{error:new Error('connection reset')},{body:fixture()}]);
 assert.equal(r.requests.length,2);
 assert.doesNotMatch(r.text,/天气查询失败/);
 assert.equal(budget(s).attempts,2);
});

test('HTTP 503 retries once and reports server category with status code',async()=>{
 const r=await run(settings(),[{status:503,body:{status:'failed',error_code:'UPSTREAM'}}]);
 assert.equal(r.requests.length,2);
 assert.match(r.text,/失败类别：彩云服务异常（HTTP 503）/);
 assert.match(r.text,/HTTP状态码：503/);
 assert.match(r.text,/接口error_code：UPSTREAM/);
});

test('HTTP 403 permission failure does not retry',async()=>{
 const r=await run(settings(),[{status:403,body:{status:'denied'}}]);
 assert.equal(r.requests.length,1);
 assert.match(r.text,/失败类别：权限\/访问被拒（HTTP 403）/);
 assert.match(r.text,/该类别不自动重试/);
});

test('HTTP 429 quota failure does not retry',async()=>{
 const r=await run(settings(),[{status:429,body:{status:'failed',error:'quota exceeded'}}]);
 assert.equal(r.requests.length,1);
 assert.match(r.text,/失败类别：额度不足（HTTP 429）/);
});

test('invalid token body is auth category, no retry, raw error not shown',async()=>{
 const r=await run(settings(),[{status:200,body:{status:'failed',error:'token is invalid'}}]);
 assert.equal(r.requests.length,1);
 assert.match(r.text,/失败类别：认证失败（Token无效或已停用）/);
 assert.doesNotMatch(r.text,/token is invalid/);
});

test('non-JSON 200 body is parse failure, no retry',async()=>{
 const r=await run(settings(),[{status:200,body:'<html>gateway</html>'}]);
 assert.equal(r.requests.length,1);
 assert.match(r.text,/失败类别：响应解析失败（非JSON，HTTP 200）/);
 assert.doesNotMatch(r.text,/gateway/);
});

test('api status not ok shows whitelisted status and error_code only',async()=>{
 const r=await run(settings(),[{status:200,body:{status:'failed',error_code:1001,error:'secret detail https://x/PRIVATE'}}]);
 assert.equal(r.requests.length,1);
 assert.match(r.text,/失败类别：接口状态异常（status=failed）/);
 assert.match(r.text,/接口error_code：1001/);
 assert.doesNotMatch(r.text,/PRIVATE|secret detail/);
});

test('ok response missing realtime is its own category',async()=>{
 const r=await run(settings(),[{status:200,body:{status:'ok',result:{}}}]);
 assert.equal(r.requests.length,1);
 assert.match(r.text,/失败类别：响应缺少实况数据/);
});

test('invalid saved coordinates are location category without requests',async()=>{
 const r=await run(settings({latitude:'91',longitude:'0'}),[{body:fixture()}]);
 assert.equal(r.requests.length,0);
 assert.match(r.text,/失败类别：已保存经纬度超出有效范围/);
});

test('formal scene failure stays concise but carries category and retry note',async()=>{
 const s=settings();
 const r=await run(s,[{error:'socket timeout'}],'scene=morning');
 assert.equal(r.requests.length,2);
 assert.match(r.text,/❌ 天气查询失败/);
 assert.match(r.text,/失败类别：网络超时（已自动重试1次）/);
 assert.doesNotMatch(r.text,/排查：|HTTP状态码/);
 assert.equal(budget(s).day.used,2);
});
