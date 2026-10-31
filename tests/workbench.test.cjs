'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const M=require('../dist/model.js'),R=require('../dist/records.js'),W=require('../dist/workbench.js');
const clone=x=>JSON.parse(JSON.stringify(x));
const make=(label,group='')=>({...R.create(M.DEFAULTS,label,{question:'覆盖变化'}),group,batchId:'batch-'+group,batchLabel:'覆盖率批次'});
function template(){const context={window:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../dist/portable-template.js'),'utf8'),context);return context.window.SoilPortableTemplate;}
function payload(html){return JSON.parse(html.match(/<script type="application\/json" id="shared-records">([\s\S]*?)<\/script>/)[1]);}
test('old schema 3 records gain organization defaults without recalculating results',()=>{
  const raw=clone(make('旧版'));for(const k of ['group','batchId','batchLabel','deletedAt'])delete raw[k];
  const restored=R.decode({schema:3,records:[raw]}).records[0];
  assert.equal(restored.group,'');assert.equal(restored.deletedAt,null);assert.deepEqual(restored.result,raw.result);
});
test('search and filters intersect and keep recycle-bin records out of active selections',()=>{
  const a=make('甲','课题一'),b=make('乙','课题二'),c={...make('丙','课题一'),deletedAt:new Date().toISOString()};
  assert.deepEqual(W.filter([a,b,c],{group:'课题一'}).map(r=>r.id),[a.id]);
  assert.deepEqual(W.filter([a,b,c],{query:'覆盖',group:'课题二',batch:b.batchId}).map(r=>r.id),[b.id]);
  assert.deepEqual(W.filter([a,b,c],{trash:true}).map(r=>r.id),[c.id]);
  assert.equal(W.filter([a,b],{query:'不存在'}).length,0);
});
test('soft deletion and restoration survive backup and preserve exact snapshots and notes',()=>{
  const a=make('保留预测','课题');a.notes.prediction='会减少';
  const removed=W.moveToTrash([a],[a.id],'2026-10-31T02:00:00Z');
  assert.equal(a.deletedAt,null);assert.equal(removed[0].deletedAt,'2026-10-31T02:00:00Z');
  const restored=W.restore(R.decode(clone(R.encode(removed))).records,[a.id]);
  assert.deepEqual(restored[0],a);
});
test('sample reads show the nearest saved point, never extrapolate or interpolate',()=>{
  const result=M.simulate(M.DEFAULTS);
  assert.equal(W.readAt(result,0),result.series[0]);
  const target=result.series[20].time+0.01;assert.equal(W.readAt(result,target),result.series[20]);
  assert.equal(W.readAt(result,45),result.series.at(-1));assert.equal(W.readAt(result,45.01),null);
  assert.throws(()=>W.readAt(result,NaN));assert.throws(()=>W.readAt(result,-1));
  assert.equal(W.readAt(M.simulate({...M.DEFAULTS,duration:5}),21),null);
});
test('portable file contains only selected records and strips notes when requested',()=>{
  const a=make('允许分享','课题一');a.notes.prediction='这段笔记应被排除';const b=make('未选择');
  const html=W.portable(template(),[a],false),data=payload(html);
  assert.equal(data.records.length,1);assert.equal(data.records[0].id,a.id);assert.ok(!html.includes(b.id));
  assert.equal(data.records[0].notes.prediction,'');assert.ok(!html.includes('这段笔记应被排除'));
  assert.equal(data.records[0].group,'课题一');assert.deepEqual(data.records[0].result,a.result);
  assert.equal(R.decode(data).records.length,1);
});
test('HTML-like notes remain JSON text, not executable markup; templates can be re-shared',()=>{
  const a=make('</script><script>throw "UNSAFE"</script>');
  a.notes.evidence='</script><img src=x onerror=alert(1)>&\u2028';
  const html=W.portable(template(),[a],true);
  const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length,6);scripts.forEach(x=>assert.doesNotThrow(()=>new vm.Script(x[1])));
  assert.equal(payload(html).records[0].notes.evidence,a.notes.evidence);
  assert.ok(!html.includes('<img src=x'));
  const base=JSON.parse(html.match(/<script type="application\/json" id="portable-template">([\s\S]*?)<\/script>/)[1]);
  const b=make('第二次分享');const next=W.portable(base,[b]);
  assert.equal(payload(next).records[0].id,b.id);assert.ok(!next.includes(a.id));
  assert.ok(!/<script[^>]+src=|<link[^>]+stylesheet/.test(next));
});
test('portable sharing rejects trash or empty data, and supports all 60 saved records',()=>{
  const a=make('样本');
  assert.throws(()=>W.portable(template(),[]));
  assert.throws(()=>W.portable(template(),[{...a,deletedAt:new Date().toISOString()}]));
  const list=Array.from({length:60},(_,i)=>({...a,id:'capacity-'+i}));
  const html=W.portable(template(),list);
  assert.equal(payload(html).records.length,60);
});


test('portable storage order preserves the selected comparison order after loading',()=>{
  const selected=[make('first'),make('second'),make('third')];
  const loaded=payload(W.portable(template(),selected)).records;
  assert.deepEqual(loaded.slice().reverse().map(r=>r.id),selected.map(r=>r.id));
});
