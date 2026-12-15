const {test}=require('node:test');
const assert=require('node:assert/strict');
const {weather,settings,fixture}=require('./weather.test.cjs');
const at=t=>Date.parse('2026-10-18T'+t+':00+08:00');
const ledger=s=>JSON.parse(s.caiyun_budget_v1||'{}');
// rows: 120 minute intensities; wet minutes get 0.1 (light rain on radar scale)
function rows(wetRanges=[],value=0.1){const r=Array(120).fill(0);for(const [a,b] of wetRanges)for(let i=a;i<b;i++)r[i]=value;return r;}
function body(minutely){
 const b=fixture();
 b.result.realtime.status='ok';
 b.result.hourly={status:'ok',temperature:[],skycon:[],precipitation:[]};
 b.result.daily={status:'ok',temperature:[{date:'2026-10-18T00:00+08:00',min:15,max:25}]};
 b.result.alert={status:'ok',content:[],adcodes:[]};
 if(minutely!==undefined)b.result.minutely=minutely;
 return b;
}
const minute=(wetRanges,extra={})=>({status:'ok',precipitation_2h:rows(wetRanges),probability:[0,0,0,0],description:'fixture',...extra});
async function base(s,t,b){const now=at(t);b.server_time=now/1000;return weather(s,b,false,{now,argument:'mode=base'});}
test('dry to rain-soon alerts once with minutes until rain, then raining stays silent',async()=>{
 const s=settings();
 assert.equal((await base(s,'08:00',body(minute([])))).notices.length,0);
 const r=await base(s,'09:00',body(minute([[25,80]])));
 assert.equal(r.notices.length,1);assert.match(r.text,/分钟级降雨提醒：约25分钟后开始下雨/);
 assert.ok(ledger(s).hazardUntil>at('09:00'));
 assert.equal((await base(s,'10:00',body(minute([[0,50]])))).notices.length,0);
});
test('dry to already raining alerts with expected stop',async()=>{
 const s=settings();
 await base(s,'08:00',body(minute([])));
 const r=await base(s,'09:00',body(minute([[0,30]])));
 assert.match(r.text,/已开始下雨，预计约30分钟后停/);
});
test('raining to dry alerts rain stopped; first-ever raining sample does not alert',async()=>{
 const s=settings();
 assert.equal((await base(s,'08:00',body(minute([[0,60]])))).notices.length,0);
 const r=await base(s,'09:00',body(minute([])));
 assert.match(r.text,/雨已停，未来两小时无雨/);
 assert.equal((await base(s,'10:00',body(minute([])))).notices.length,0);
});
test('continuous rain forecasts stop only once per episode',async()=>{
 const s=settings();
 await base(s,'08:00',body(minute([[0,120]])));
 const r=await base(s,'09:00',body(minute([[0,30]])));
 assert.match(r.text,/雨预计约30分钟后停/);
 assert.equal((await base(s,'10:00',body(minute([[0,20]])))).notices.length,0);
});
test('missing, denied or malformed minutely is unknown: no alert, state preserved',async()=>{
 const s=settings();
 await base(s,'08:00',body(minute([])));
 for(const [t,m] of [['09:00',undefined],['10:00',{status:'denied'}],
   ['11:00',{status:'ok',precipitation_2h:rows([[0,60]]).slice(0,30)}],
   ['13:00',{status:'ok',precipitation_2h:rows([[0,60]],NaN)}],
   ['14:00',{status:'ok',precipitation_2h:rows([[0,60]],-1)}]]){
  assert.equal((await base(s,t,body(m))).notices.length,0,t);
  assert.equal(ledger(s).minutely.kind,'dry',t);
 }
});
test('intensity threshold and spike rejection: 0.03 dry, 0.031 wet, isolated minutes dry',async()=>{
 let s=settings();
 await base(s,'08:00',body(minute([])));
 assert.equal((await base(s,'09:00',body({status:'ok',precipitation_2h:rows([[10,60]],0.03)}))).notices.length,0);
 s=settings();
 await base(s,'08:00',body(minute([])));
 assert.match((await base(s,'09:00',body({status:'ok',precipitation_2h:rows([[10,60]],0.031)}))).text,/约10分钟后开始下雨/);
 s=settings();
 await base(s,'08:00',body(minute([])));
 assert.equal((await base(s,'09:00',body(minute([[10,11],[30,32]])))).notices.length,0);
});
test('rain starting beyond 60 minutes does not alert yet, at 60 it does',async()=>{
 let s=settings();
 await base(s,'08:00',body(minute([])));
 assert.equal((await base(s,'09:00',body(minute([[61,120]])))).notices.length,0);
 s=settings();
 await base(s,'08:00',body(minute([])));
 assert.match((await base(s,'09:00',body(minute([[60,120]])))).text,/约60分钟后开始下雨/);
});
test('invalid probability is ignored, valid probability is not required to alert',async()=>{
 const s=settings();
 await base(s,'08:00',body(minute([],{probability:[2,-1]})));
 assert.match((await base(s,'09:00',body(minute([[15,60]],{probability:'bad'})))).text,/约15分钟后开始下雨/);
});
test('stale server_time makes minutely unknown and silent',async()=>{
 const s=settings();
 await base(s,'08:00',body(minute([])));
 const b=body(minute([[5,60]]));b.server_time=at('09:00')/1000-7200;
 const r=await weather(s,b,false,{now:at('09:00'),argument:'mode=base'});
 assert.equal(r.notices.length,0);assert.equal(ledger(s).minutely.kind,'dry');
});
test('fixed summary carries one minutely line; absent block adds none',async()=>{
 let b=body(minute([]));b.server_time=at('17:00')/1000;
 let r=await weather(settings(),b,false,{now:at('17:00'),argument:'scene=evening'});
 assert.match(r.text,/分钟级预报：未来两小时无雨/);
 b=body(minute([[25,80]]));b.server_time=at('17:00')/1000;
 r=await weather(settings(),b,false,{now:at('17:00'),argument:'scene=evening'});
 assert.match(r.text,/分钟级预报：约25分钟后开始下雨/);
 b=body(undefined);b.server_time=at('17:00')/1000;
 r=await weather(settings(),b,false,{now:at('17:00'),argument:'scene=evening'});
 assert.doesNotMatch(r.text,/分钟级预报/);
});
test('preview shows minutely line and capability without consuming formal state',async()=>{
 const s=settings();
 await base(s,'16:00',body(minute([])));
 const b=body(minute([[25,80]]));b.server_time=at('17:00')/1000;
 const r=await weather(s,b,false,{now:at('17:00'),argument:'scene=evening&preview=1'});
 assert.match(r.text,/分钟级预报：约25分钟后开始下雨/);
 assert.match(r.text,/分钟级：可用/);
 assert.equal(ledger(s).minutely.kind,'dry');
 const denied=body({status:'denied'});denied.server_time=at('17:00')/1000;
 const r2=await weather(settings(),denied,false,{now:at('17:00'),argument:'scene=evening&preview=1'});
 assert.match(r2.text,/分钟级：缺权限（未知）/);
});
