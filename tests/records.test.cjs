'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const M=require('../dist/model.js'),R=require('../dist/records.js');
const clone=x=>JSON.parse(JSON.stringify(x));
test('snapshot round-trip preserves every number, configuration, ID and note',()=>{
  const a=R.create(M.DEFAULTS,'覆盖实验',{question:'覆盖的影响？',prediction:'泥沙减少',evidence:'18.785 g/m²'});
  const b=R.decode(clone(R.encode([a]))).records[0];
  assert.deepEqual(b,a);assert.ok(Object.isFrozen(a.result.series[0]));assert.ok(Object.isFrozen(a.params));
  assert.equal(a.result.metadata.coefficients.splash,M.SOILS.loam.splash);
  assert.throws(()=>{a.result.totals.runoff=0;});
});
test('schema 3 import never invokes a changed model and preserves old version',()=>{
  const raw=clone(R.create(M.DEFAULTS,'原始实验',{}));raw.version=raw.result.metadata.version='saved-engine-older';
  const context={SoilModel:{...M,simulate(){throw Error('must not recalculate');}}};context.globalThis=context;
  vm.runInNewContext(fs.readFileSync(require.resolve('../dist/records.js'),'utf8'),context);
  const recovered=context.SoilRecords.decode({schema:3,records:[raw]}).records[0];
  assert.equal(recovered.version,'saved-engine-older');assert.equal(recovered.result.totals.runoff,raw.result.totals.runoff);
});
test('legacy migration is explicit, deterministic, and retains original totals',()=>{
  const old={schema:2,modelVersion:'old',records:[{params:M.DEFAULTS,label:'旧实验',created:'2026-10-30T08:00:00.000Z',totals:{runoff:999}}]};
  const a=R.decode(old),b=R.decode(old);
  assert.equal(a.migrated,true);assert.equal(a.records[0].id,b.records[0].id);
  assert.equal(a.records[0].legacy.originalTotals.runoff,999);assert.notEqual(a.records[0].result.totals.runoff,999);
  assert.match(a.records[0].legacy.reason,/不代表旧版原始结果/);assert.equal(old.records[0].totals.runoff,999);
});
test('duplicate import is idempotent; conflicting notes preserve both copies',()=>{
  const a=R.create(M.DEFAULTS,'同条件实验',{prediction:'减少'});
  assert.equal(R.merge([a],[clone(a)]).duplicates,1);
  const b=clone(a);b.notes.prediction='增加';
  const conflict=R.merge([a],[b]);assert.equal(conflict.conflicts,1);assert.equal(conflict.records.length,2);
  assert.notEqual(conflict.fresh[0].id,a.id);assert.equal(conflict.fresh[0].parentId,a.id);
  assert.equal(a.notes.prediction,'减少');
  const independent=R.create(M.DEFAULTS,'同条件重做',{prediction:'减少'});
  assert.equal(R.merge([a],[independent]).fresh.length,1);
});
test('invalid snapshot batch is rejected before any existing records change',()=>{
  const a=R.create(M.DEFAULTS,'保留',{}),bad=clone(a);bad.id='invalid';bad.result.series[10].runoff+=1;
  const existing=[a],before=JSON.stringify(existing);
  assert.throws(()=>R.decode({schema:3,records:[a,bad]}),/收支/);
  assert.equal(JSON.stringify(existing),before);
  for(const mutate of [
    r=>r.result.totals.sediment+=1,r=>r.result.series[1].time=0,
    r=>r.result.metadata.version='wrong',r=>delete r.params.rain,
    r=>delete r.result.metadata.simulationDurationMinutes,r=>r.result.metadata.remainingSuspendedGm2+=1,
    r=>r.params.rain=61,r=>r.result.series[2].rainfall=null,
    r=>r.result.metadata.slopeLengthM+=1,
    r=>r.result.series[2].effectiveCover=r.result.series[1].effectiveCover+1,
    r=>r.result.metadata.finalEffectiveCoverPercent+=1,
    r=>r.result.metadata.practiceEffects.flow=0
  ]){const r=clone(a);mutate(r);assert.throws(()=>R.validate(r));}
});
test('capacity is checked after duplicate removal; recomputation gets a new linked ID',()=>{
  const all=Array.from({length:60},(_,i)=>({...R.create({...M.DEFAULTS,rain:0},'r'+i,{}),id:'test-'+i}));
  assert.equal(R.merge(all,[clone(all[0])]).records.length,60);
  assert.throws(()=>R.merge(all,[R.create(M.DEFAULTS,'超额',{})]),/60/);
  const fresh=R.create(all[0].params,'重算',{},all[0].id);
  assert.notEqual(fresh.id,all[0].id);assert.equal(fresh.parentId,all[0].id);
  assert.equal(R.delta(10,0).relative,null);assert.deepEqual(R.delta(5,10),{absolute:-5,relative:-50});
});
test('all parameter corners produce importable full snapshots including zero runoff',()=>{
  for(const soil of ['sand','loam','clay'])for(const rain of [0,120])for(const slope of [0,35])for(const cover of [0,100]){
    const record=R.create({soil,rain,slope,cover,duration:90},'边界',{});
    assert.equal(R.decode(R.encode([record])).records[0].result.totals.sediment,record.result.totals.sediment);
  }
});
test('standalone contains six valid embedded scripts and no required external asset',()=>{
  const html=fs.readFileSync(require('node:path').join(__dirname,'../dist/standalone.html'),'utf8');
  assert.ok(!/<script[^>]*src=|<link[^>]*stylesheet/.test(html));
  const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length,6);
  scripts.forEach(s=>assert.doesNotThrow(()=>new vm.Script(s[1])));
  assert.match(html,/旧参数恢复/);assert.match(html,/geo-soil-lab-snapshots/);
});


test('identical legacy entries remain separate and can be re-imported without duplication',()=>{
  const item={params:M.DEFAULTS,label:'旧记录',created:'2026-10-30T08:00:00.000Z'};
  const source={schema:2,records:[item,clone(item)]};
  const first=R.decode(source).records,second=R.decode(source).records;
  assert.equal(first.length,2);assert.notEqual(first[0].id,first[1].id);
  assert.equal(R.merge(first,second).duplicates,2);
});

test('old complete snapshots retain their original parameters and values without recomputation',()=>{
  const old=clone(R.create(M.DEFAULTS,'旧版完整记录',{}));
  for(const p of [old.params,old.result.params]){delete p.disturbance;delete p.practice;}
  old.version=old.result.metadata.version='0.2.0-teaching';
  for(const key of ['slopeLengthM','slopeLengthFactor','disturbanceEffects','practiceEffects'])delete old.result.metadata[key];
  const originalRunoff=old.result.totals.runoff;
  const restored=R.decode({schema:3,records:[old]}).records[0];
  assert.deepEqual(restored.params,old.params);
  assert.equal(restored.result.totals.runoff,originalRunoff);
  assert.equal(restored.version,'0.2.0-teaching');
  assert.equal(restored.params.practice,undefined);
});
