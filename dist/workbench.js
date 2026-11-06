/* Organization, sampled readout and portable sharing. No model recalculation. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./records.js'));
  else root.SoilWorkbench=factory(root.SoilRecords);
})(typeof globalThis!=='undefined'?globalThis:this,function(R){
  'use strict';
  const clean=(x,n=80)=>typeof x==='string'?x.trim().slice(0,n):'';
  function fields(r){return {group:clean(r.group),batchId:clean(r.batchId,120),batchLabel:clean(r.batchLabel,100),deletedAt:typeof r.deletedAt==='string'&&Number.isFinite(Date.parse(r.deletedAt))?r.deletedAt:null};}
  function filter(records,{query='',group=null,batch='',trash=false}={}){
    const q=clean(query,200).toLocaleLowerCase();
    return records.filter(r=>!!r.deletedAt===trash&&(group===null||r.group===group)&&(!batch||r.batchId===batch)&&
      (!q||[r.label,r.group,r.batchLabel,r.notes.question,r.version,{sand:'砂土',loam:'壤土',clay:'黏土'}[r.params.soil],
        {none:'无额外扰动',light:'轻度扰动',heavy:'重度扰动'}[r.params.disturbance],
        {none:'无治理措施',buffer:'坡脚植被缓冲带',revegetation:'退耕还林还草',contour:'等高耕作',conservation:'保护性耕作',terrace:'梯田',fishpit:'鱼鳞坑'}[r.params.practice]].join(' ').toLocaleLowerCase().includes(q)));
  }
  function moveToTrash(records,ids,now=new Date().toISOString()){
    const set=new Set(ids);
    return records.map(r=>set.has(r.id)&&!r.deletedAt?{...r,deletedAt:now}:r);
  }
  function restore(records,ids){const set=new Set(ids);return records.map(r=>set.has(r.id)?{...r,deletedAt:null}:r);}
  function readAt(result,time){
    if(!Number.isFinite(time)||time<0)throw new Error('读数时间无效');
    const s=result.series;
    if(time>s.at(-1).time+1e-8)return null;
    let lo=0,hi=s.length-1;
    while(lo<hi){const m=Math.floor((lo+hi)/2);if(s[m].time<time)lo=m+1;else hi=m;}
    if(lo>0&&time-s[lo-1].time<=s[lo].time-time)lo--;
    return s[lo];
  }
  const json=x=>JSON.stringify(x).replace(/[<>&\u2028\u2029]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  function portable(template,records,includeNotes=true){
    if(typeof template!=='string'||!template.includes('<!--SOIL_ATTACHMENTS-->'))throw new Error('分享模板未加载，请重新打开完整项目或单文件版');
    if(!records.length||records.some(r=>r.deletedAt))throw new Error('请先选择有效实验记录');
    const copied=R.decode(R.encode(records)).records.map(r=>({...r,notes:includeNotes?r.notes:R.notes({})}));
    const payload=R.encode(copied.slice().reverse());
    return template.replace('<!--SOIL_ATTACHMENTS-->',()=>'<script type="application/json" id="portable-template">'+json(template)+'</script>\n<script type="application/json" id="shared-records">'+json(payload)+'</script>');
  }
  return Object.freeze({clean,fields,filter,moveToTrash,restore,readAt,json,portable});
});
