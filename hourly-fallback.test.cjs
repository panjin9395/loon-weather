const {test}=require('node:test');
const assert=require('node:assert/strict');
const {weather,settings,fixture}=require('./weather.test.cjs');
const at=t=>Date.parse('2026-10-18T'+t+':00+08:00');
const ledger=s=>JSON.parse(s.caiyun_budget_v1||'{}');
// rows: [skycon, probability] for current hour, +1h, +2h from the run hour.
function body(hour,rows,minutely){
 const b=fixture();
 b.result.realtime.status='ok';
 const dt=i=>'2026-10-18T'+String(hour+i).padStart(2,'0')+':00+08:00';
 b.result.hourly={status:'ok',temperature:[],
  skycon:rows.map((r,i)=>({datetime:dt(i),value:r[0]})),
  precipitation:rows.map((r,i)=>({datetime:dt(i),probability:r[1]}))};
 b.result.daily={status:'ok',temperature:[{date:'2026-10-18T00:00+08:00',min:15,max:25}]};
 b.result.alert={status:'ok',content:[],adcodes:[]};
 if(minutely!==undefined)b.result.minutely=minutely;
 return b;
}
const dry=[['CLOUDY',0],['CLOUDY',10],['CLOUDY',20]];
async function base(s,t,b){const now=at(t);b.server_time=now/1000;return weather(s,b,false,{now,argument:'mode=base'});}
test('minutely absent: rain risk in hour 3 alerts once as hourly estimate, then stays silent',async()=>{
 const s=settings();
 assert.equal((await base(s,'08:00',body(8,dry))).notices.length,0);
 const r=await base(s,'09:00',body(9,[['CLOUDY',10],['CLOUDY',20],['LIGHT_RAIN',70]]));
 assert.equal(r.notices.length,1);
 assert.match(r.text,/小时级降雨提醒：未来3小时降雨概率升至70%，11:00起有降雨风险，出门带伞（逐小时预报估计；分钟级不可用/);
 assert.ok(ledger(s).hazardUntil>at('09:00'));
 assert.equal((await base(s,'10:00',body(10,[['LIGHT_RAIN',70],['LIGHT_RAIN',80],['CLOUDY',10]]))).notices.length,0);
});
test('probability threshold boundary: 59 stays silent, 60 alerts',async()=>{
 let s=settings();
 await base(s,'08:00',body(8,dry));
 assert.equal((await base(s,'09:00',body(9,[['CLOUDY',10],['CLOUDY',20],['CLOUDY',59]]))).notices.length,0);
 s=settings();
 await base(s,'08:00',body(8,dry));
 assert.match((await base(s,'09:00',body(9,[['CLOUDY',10],['CLOUDY',20],['CLOUDY',60]]))).text,/小时级降雨提醒.*升至60%/);
});
test('skycon-only rain and snow alert with hourly wording even at low probability',async()=>{
 let s=settings();
 await base(s,'08:00',body(8,dry));
 assert.match((await base(s,'09:00',body(9,[['CLOUDY',0],['CLOUDY',10],['MODERATE_RAIN',30]]))).text,/小时级降雨提醒.*11:00起有降雨风险/);
 s=settings();
 await base(s,'08:00',body(8,dry));
 assert.match((await base(s,'09:00',body(9,[['CLOUDY',0],['CLOUDY',10],['LIGHT_SNOW',30]]))).text,/小时级降雨提醒.*有降雪风险/);
});
test('minutely available: hourly fallback never alerts',async()=>{
 const s=settings();
 const minute={status:'ok',precipitation_2h:Array(120).fill(0),probability:[0,0,0,0]};
 assert.equal((await base(s,'08:00',body(8,dry,minute))).notices.length,0);
 assert.equal((await base(s,'09:00',body(9,[['CLOUDY',10],['CLOUDY',20],['LIGHT_RAIN',90]],minute))).notices.length,0);
});
test('missing or invalid hourly data is unknown: no alert, state preserved',async()=>{
 const s=settings();
 await base(s,'08:00',body(8,dry));
 const mutations=[
  b=>{b.result.hourly={status:'ok',temperature:[],skycon:[],precipitation:[]};},
  b=>{b.result.hourly.status='denied';},
  b=>{b.result.hourly.precipitation.forEach(x=>x.probability=101);b.result.hourly.skycon.forEach(x=>x.value='INVALID');},
  b=>{b.result.hourly.precipitation.forEach(x=>x.datetime=x.datetime.replace('+08:00',''));b.result.hourly.skycon.forEach(x=>x.datetime=x.datetime.replace('+08:00',''));}
 ];
 for(const hour of [9,10,11,13]){
  const b=body(hour,[['LIGHT_RAIN',90],['LIGHT_RAIN',90],['LIGHT_RAIN',90]]);mutations[hour===13?3:hour-9](b);
  assert.equal((await base(s,String(hour).padStart(2,'0')+':00',b)).notices.length,0);
  assert.equal(ledger(s).hourlyRain.kind,'dry');
 }
});
test('first-ever wet sample does not alert; next-hour evidence is not duplicated by fallback',async()=>{
 let s=settings();
 assert.equal((await base(s,'08:00',body(8,[['CLOUDY',10],['CLOUDY',20],['LIGHT_RAIN',70]]))).notices.length,0);
 s=settings();
 await base(s,'08:00',body(8,dry));
 const r=await base(s,'09:00',body(9,[['CLOUDY',10],['LIGHT_RAIN',70],['LIGHT_RAIN',80]]));
 assert.equal(r.notices.length,1);
 assert.match(r.text,/预报变天提醒/);
 assert.doesNotMatch(r.text,/小时级降雨提醒/);
});
test('fixed summary uses hourly line when minutely absent; capability wording is honest',async()=>{
 let b=body(17,[['CLOUDY',0],['CLOUDY',10],['LIGHT_RAIN',70]]);b.server_time=at('17:00')/1000;
 let r=await weather(settings(),b,false,{now:at('17:00'),argument:'scene=evening&preview=1'});
 assert.match(r.text,/未来3小时最高降雨概率：70%；建议带伞，19:00起有降雨风险（逐小时预报估计；分钟级不可用）/);
 assert.equal((r.text.match(/最高降雨概率/g)||[]).length,1);
 assert.match(r.text,/分钟级：未开通\/不可用（未知/);
 assert.doesNotMatch(r.text,/分钟级：结构异常/);
 b=body(17,dry,{status:'ok',precipitation_2h:Array(30).fill(0)});b.server_time=at('17:00')/1000;
 r=await weather(settings(),b,false,{now:at('17:00'),argument:'scene=evening&preview=1'});
 assert.match(r.text,/分钟级：结构异常（未知；数据不完整）/);
});
test('preview does not consume hourly fallback state',async()=>{
 const s=settings();
 await base(s,'16:00',body(16,dry));
 const b=body(17,[['CLOUDY',10],['CLOUDY',20],['LIGHT_RAIN',70]]);b.server_time=at('17:00')/1000;
 const r=await weather(s,b,false,{now:at('17:00'),argument:'scene=evening&preview=1'});
 assert.match(r.text,/逐小时预报估计；分钟级不可用/);
 assert.equal(ledger(s).hourlyRain.kind,'dry');
});
