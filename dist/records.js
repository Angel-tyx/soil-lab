/* Versioned experiment snapshots. Importing schema 3 never calls the model. */
(function(root,factory){
  'use strict';
  if(typeof module==='object'&&module.exports) module.exports=factory(require('./model.js'));
  else root.SoilRecords=factory(root.SoilModel);
})(typeof globalThis!=='undefined'?globalThis:this,function(M){
  'use strict';
  const SCHEMA=3, MAX_RECORDS=60;
  const NOTE_KEYS=['question','prediction','observation','evidence','explanation','nextStep'];
  const BASE_KEYS=['time','rainfall','infiltration','runoff','discharge','sediment','detachment','deposition','surfaceWater','suspended','rainIntensity','infiltrationRate'];
  const CURRENT_KEYS=[...BASE_KEYS,'effectiveCover','coverLoss'];
  const CUMULATIVE=['rainfall','infiltration','runoff','sediment','detachment','deposition'];
  const clone=x=>JSON.parse(JSON.stringify(x));
  const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
  const finite=x=>typeof x==='number'&&Number.isFinite(x);
  function fail(message){throw new Error(message);}
  function freeze(x){if(object(x)||Array.isArray(x)){Object.values(x).forEach(freeze);Object.freeze(x);}return x;}
  function notes(input){const out={};NOTE_KEYS.forEach(k=>out[k]=typeof input?.[k]==='string'?input[k].slice(0,3000):'');return out;}
  function parameters(p,version=M.VERSION){
    const oldKeys=['soil','slope','rain','duration','cover'];
    if(!object(p)||!oldKeys.every(k=>Object.hasOwn(p,k))) fail('实验条件缺少必需字段');
    const modern=['disturbance','practice'].every(k=>Object.hasOwn(p,k));
    if(!modern&&(version===M.VERSION||['disturbance','practice'].some(k=>Object.hasOwn(p,k)))) fail('实验条件缺少必需字段');
    const out=M.normalize(p),step={slope:1,rain:5,duration:5,cover:5};
    if(!modern&&p.slope>35) fail('旧模型坡度超出原有范围');
    if(Object.keys(step).some(k=>Math.abs(out[k]/step[k]-Math.round(out[k]/step[k]))>1e-9)) fail('参数不符合界面步长');
    return modern?out:Object.fromEntries(oldKeys.map(k=>[k,out[k]]));
  }
  function uid(){return 'r-'+(globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));}
  function hash(text){let a=2166136261,b=5381;for(let i=0;i<text.length;i++){a=Math.imul(a^text.charCodeAt(i),16777619);b=Math.imul(b,33)^text.charCodeAt(i);}return (a>>>0).toString(36)+(b>>>0).toString(36);}
  function same(a,b){return JSON.stringify(a)===JSON.stringify(b);}
  function snapshot(raw,p,version){
    if(!object(raw)||!object(raw.metadata)||!object(raw.totals)||!object(raw.balance)||!Array.isArray(raw.series)||raw.series.length<2||raw.series.length>10000) fail('结果快照不完整或时间序列过长');
    if(!same(parameters(raw.params,version),p)||raw.metadata.version!==version) fail('快照条件或模型版本与记录不一致');
    const meta=raw.metadata, keys=version===M.VERSION?CURRENT_KEYS:BASE_KEYS;
    for(const k of ['dtSeconds','sampleSeconds','areaM2','horizontalLengthM','widthM']) if(!finite(meta[k])||meta[k]<=0) fail('快照计算配置无效');
    if(version===M.VERSION){
      if(!finite(meta.slopeLengthM)||Math.abs(meta.slopeLengthM-20)>1e-6||
        Math.abs(meta.horizontalLengthM-meta.slopeLengthM*Math.cos(p.slope*Math.PI/180))>1e-6||
        !finite(meta.slopeLengthFactor)||Math.abs(meta.slopeLengthFactor-1)>1e-6||
        meta.initialCoverPercent!==p.cover||!finite(meta.finalEffectiveCoverPercent)||
        !object(meta.vegetationDynamics)||!finite(meta.vegetationDynamics.maxRelativeLoss)||
        !finite(meta.vegetationDynamics.rainStressRate)||!finite(meta.vegetationDynamics.flowStressRate)||
        !object(meta.disturbanceEffects)||!object(meta.practiceEffects))fail('坡面几何、动态覆盖或措施参数快照不完整');
      for(const [key,value] of Object.entries(M.DISTURBANCES[p.disturbance]))if(key!=='label'&&meta.disturbanceEffects[key]!==value)fail('人为扰动参数快照不一致');
      for(const [key,value] of Object.entries(M.PRACTICES[p.practice]))if(key!=='label'&&meta.practiceEffects[key]!==value)fail('治理措施参数快照不一致');
    }
    if(meta.calibrated!==false||meta.kind!=='uncalibrated-teaching-model') fail('仅支持本实验室的未校准教学模型快照');
    if(!finite(meta.simulationDurationMinutes)||!finite(meta.remainingSurfaceWaterMm)||!finite(meta.remainingSuspendedGm2)||typeof meta.recessionTruncated!=='boolean') fail('快照终止状态缺失');
    if(!finite(meta.recessionMinutes)||meta.recessionMinutes<0||meta.recessionMinutes>60||meta.rainfallDurationMinutes!==p.duration) fail('快照时间配置无效');
    let prev=null;
    for(const s of raw.series){
      if(!object(s)||keys.some(k=>!finite(s[k])||s[k]<-1e-8||s[k]>1e9)) fail('时间序列含缺失、非有限或越界数值');
      if(prev&&(s.time<=prev.time||CUMULATIVE.some(k=>s[k]<prev[k]-1e-7))) fail('时间序列顺序或累计量不一致');
      if(version===M.VERSION&&(s.effectiveCover>p.cover+1e-7||s.coverLoss>p.cover+1e-7||Math.abs(s.coverLoss-(p.cover-s.effectiveCover))>1e-7||prev&&s.effectiveCover>prev.effectiveCover+1e-7)) fail('动态植被覆盖序列不一致');
      if(Math.abs(s.rainfall-s.infiltration-s.runoff-s.surfaceWater)>1e-5||Math.abs(s.detachment-s.deposition-s.sediment-s.suspended)>1e-5) fail('快照水沙收支不一致');
      prev=s;
    }
    if(raw.series[0].time!==0||Math.abs(prev.time-p.duration-meta.recessionMinutes)>1e-6||Math.abs(prev.time-meta.simulationDurationMinutes)>1e-6) fail('快照时间范围不一致');
    if(Math.abs(prev.rainfall-p.rain*p.duration/60)>1e-6) fail('快照总雨量与实验条件不一致');
    if(keys.some(k=>!finite(raw.totals[k])||Math.abs(raw.totals[k]-prev[k])>1e-7)) fail('汇总结果与时间序列不一致');
    if(version===M.VERSION&&(Math.abs(raw.series[0].effectiveCover-p.cover)>1e-7||Math.abs(meta.finalEffectiveCoverPercent-prev.effectiveCover)>1e-7)) fail('动态植被覆盖起止状态不一致');
    for(const k of ['water','sediment','maxWaterError','maxSedimentError']) if(!finite(raw.balance[k])||Math.abs(raw.balance[k])>1e-5) fail('快照收支误差无效');
    const t=raw.totals;
    if(Math.abs(meta.remainingSurfaceWaterMm-t.surfaceWater)>1e-7||Math.abs(meta.remainingSuspendedGm2-t.suspended)>1e-7||meta.recessionTruncated!==(t.surfaceWater>1e-6||t.suspended>1e-6)) fail('快照剩余水沙标记不一致');
    if(!finite(t.peakDischarge)||t.peakDischarge<0||t.peakDischarge+1e-7<Math.max(...raw.series.map(s=>s.discharge))) fail('峰值出流强度无效');
    if(t.runoffStart!==null&&(!finite(t.runoffStart)||t.runoffStart<0||t.runoffStart>prev.time)) fail('产流时间无效');
    if(Math.abs(meta.areaM2-meta.horizontalLengthM*meta.widthM)>1e-6||Math.abs(t.runoffLitres-t.runoff*meta.areaM2)>1e-5||Math.abs(t.sedimentGrams-t.sediment*meta.areaM2)>1e-5) fail('面积或总量换算不一致');
    if(!finite(t.runoffLitres)||!finite(t.sedimentGrams)||!finite(t.runoffCoefficient)) fail('快照总量缺失');
    return freeze(clone(raw));
  }
  function validate(item){
    if(!object(item)||typeof item.id!=='string'||!/^[a-zA-Z0-9_-]{1,120}$/.test(item.id)) fail('记录标识无效');
    if(typeof item.version!=='string'||!item.version||item.version.length>100) fail('记录模型版本无效');
    if(typeof item.created!=='string'||!Number.isFinite(Date.parse(item.created))) fail('记录日期无效');
    const p=parameters(item.params,item.version), out={id:item.id,label:String(item.label||'实验记录').slice(0,60),created:item.created,params:freeze(p),version:item.version,result:snapshot(item.result,p,item.version),notes:notes(item.notes),group:typeof item.group==='string'?item.group.trim().slice(0,80):'',batchId:typeof item.batchId==='string'?item.batchId.slice(0,120):'',batchLabel:typeof item.batchLabel==='string'?item.batchLabel.slice(0,100):'',deletedAt:typeof item.deletedAt==='string'&&Number.isFinite(Date.parse(item.deletedAt))?item.deletedAt:null};
    if(item.parentId) out.parentId=String(item.parentId).slice(0,120);
    if(item.legacy) out.legacy=freeze(clone(item.legacy));
    return out;
  }
  function create(p,label,note,parentId){
    const params=parameters(M.normalize(p)), result=M.simulate(params);
    result.metadata.coefficients=clone(M.SOILS[params.soil]);
    return validate({id:uid(),label:label||'自由实验',created:new Date().toISOString(),params,version:M.VERSION,result,notes:note,parentId});
  }
  function migrate(item,sourceVersion){
    if(!object(item)) fail('旧记录格式无效');
    const p=M.normalize(item.params);
    const created=typeof item.created==='string'&&Number.isFinite(Date.parse(item.created))?item.created:'1970-01-01T00:00:00.000Z';
    const identity={params:p,label:String(item.label||'旧实验').slice(0,60),created,version:item.version||sourceVersion||'未知'};
    const out=create(p,identity.label,{});
    out.id='legacy-'+hash(JSON.stringify(identity));
    out.created=created;
    out.legacy=freeze({sourceVersion:String(identity.version).slice(0,100),reconstructed:true,reason:'旧格式没有完整时间序列；本记录由旧参数按当前模型恢复，不代表旧版原始结果。',originalTotals:object(item.totals)?clone(item.totals):null,originalBalance:object(item.balance)?clone(item.balance):null});
    return out;
  }
  function decode(data){
    if(!object(data)||![2,3].includes(data.schema)||!Array.isArray(data.records)||data.records.length>MAX_RECORDS) fail('请导入本实验室的 JSON 备份，最多60条');
    const list=data.records.map(x=>data.schema===3?validate(x):migrate(x,data.modelVersion||data.version));
    if(data.schema===2){const seen=new Map();for(const r of list){const n=seen.get(r.id)||0;seen.set(r.id,n+1);if(n)r.id+='-'+n;}}
    if(new Set(list.map(r=>r.id)).size!==list.length) fail('备份中有重复标识，请检查文件');
    return {records:list,migrated:data.schema===2};
  }
  function merge(existing,incoming){
    const index=new Map(existing.map(r=>[r.id,r])),fresh=[];let duplicates=0,conflicts=0;
    for(const r of incoming){
      const old=index.get(r.id);
      if(old){
        if(same(old,r)){duplicates++;continue;}
        const preserved={...r,id:uid(),parentId:r.id,label:(r.label+'（导入副本）').slice(0,60)};
        fresh.push(preserved);index.set(preserved.id,preserved);conflicts++;continue;
      }
      fresh.push(r);index.set(r.id,r);
    }
    if(existing.length+fresh.length>MAX_RECORDS) fail('合并后超过60条记录，请先备份并移除旧记录');
    return {records:[...fresh,...existing],fresh,duplicates,conflicts};
  }
  function encode(records){return {schema:SCHEMA,appVersion:'0.7.1',exportedAt:new Date().toISOString(),notice:'仅考虑坡面水蚀的完整教学模拟快照；导入不重算。笔记为使用者填写。',records};}
  function delta(value,baseline){return {absolute:value-baseline,relative:Math.abs(baseline)<1e-12?null:(value-baseline)/baseline*100};}
  function configuration(r){const m=r.result.metadata;return JSON.stringify([r.version,m.dtSeconds,m.sampleSeconds,m.recessionMinutes,m.widthM,m.slopeLengthM??null]);}
  return Object.freeze({SCHEMA,MAX_RECORDS,NOTE_KEYS,notes,create,validate,decode,merge,encode,delta,configuration});
});
