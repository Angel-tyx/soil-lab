/* Browser-only UI. Computation and guidance live in separate, testable modules. */
(() => {
  'use strict';
  const M = window.SoilModel, T = window.SoilTutor, R = window.SoilRecords, W = window.SoilWorkbench;
  const $ = id => document.getElementById(id);
  const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt = (v, digits = 2) => Number(v).toLocaleString('zh-CN', {minimumFractionDigits: digits, maximumFractionDigits: digits});
  const disturbanceName=p=>p.disturbance?M.DISTURBANCES[p.disturbance].label:'旧版未设置';
  const practiceName=p=>p.practice?(p.practice==='none'?'无治理措施':M.PRACTICE_INFO[p.practice].group+' · '+M.PRACTICES[p.practice].label):'旧版未设置';
  const sceneCaption=p=>[M.SOILS[p.soil].label,p.disturbance&&p.disturbance!=='none'?M.DISTURBANCES[p.disturbance].label:null,p.practice&&p.practice!=='none'?M.PRACTICES[p.practice].label:null].filter(Boolean).join(' · ')||'坡面预设';
  const colors = ['#56866a','#bd8653','#7196ab','#9a9d60','#ae7665','#6e8f8b','#ac985f','#7b8b55','#968793'];
  const MAX_RECORDS = R.MAX_RECORDS;
  let storage=null, saveQueue=Promise.resolve(), saveRevision=0, currentRecord=null, draftTimer;
  let draft={question:'',prediction:'',group:''};
  let pendingSave=false,ready=false;
  let sharedMode=false,undoIds=[],cursorTime=30,filters={query:'',group:null,batch:'',trash:false};
  let records = [], selected = new Set(), current = null, currentIndex = 0, playing = false;
  let exampleSession = null;
  let page = 'lab', lastFrame = 0, playbackFloat = 0, toastTimer, detailRecord = null, serial = 0;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function toast(text) { $('toast').textContent = text; $('toast').classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('visible'), 4000); }
  if (!M || !T || !R || !W) { toast('模型文件未能加载，请确认项目文件完整后重新打开。'); return; }
  function params() {
    return {soil: document.querySelector('input[name="soil"]:checked').value,
      slope: +$('slope').value, rain: +$('rain').value, duration: +$('duration').value, cover: +$('cover').value,
      disturbance:$('disturbance').value,practice:$('practice').value};
  }
  function setParams(p) { document.querySelector('input[name="soil"][value="' + p.soil + '"]').checked = true; ['slope','rain','duration','cover'].forEach(k => $(k).value = p[k]);$('disturbance').value=p.disturbance||'none';$('practice').value=p.practice||'none';updateLabels(); }
  function updateSceneInfo(){
    const p=current?current.params:params(),meta=current?.metadata;
    const slopeLength=meta?.slopeLengthM??20,horizontal=meta?.horizontalLengthM??slopeLength*Math.cos(p.slope*Math.PI/180),width=meta?.widthM??5;
    $('scene-scale').innerHTML='实际坡长 '+fmt(slopeLength,1)+' m · 水平投影 '+fmt(horizontal,1)+' m × '+fmt(width,0)+' m <span>/ 示意图</span>';
    const s=current?.series[currentIndex],effective=Number.isFinite(s?.effectiveCover)?s.effectiveCover:p.cover;
    $('scene-cover').textContent=(current?'有效覆盖 ':'初始覆盖 ')+fmt(effective,1)+'%'+(current&&Number.isFinite(s?.effectiveCover)?' · 初始 '+p.cover+'%':'');
  }
  function updateLabels() {
    const p = params(), units = {slope:'°',rain:'mm/h',duration:'min',cover:'%'};
    Object.keys(units).forEach(k => $(k+'-value').innerHTML = esc(p[k]) + ' <small>' + units[k] + '</small>');
    $('rain-total').innerHTML = fmt(p.rain*p.duration/60,1) + ' <small>mm</small>';
    const soil=M.SOILS[p.soil];
    $('soil-note').textContent = soil.description;
    $('soil-properties').innerHTML='<strong>这一预设同时改变</strong><span>入渗能力　'+soil.initialInfiltration+' → '+soil.finalInfiltration+' mm/h</span><span>抗蚀相关　雨滴 / 水流剥离系数 '+soil.splash+' / '+soil.flow+'；临界剪切 '+soil.criticalShear+'</span><span>沉降速率　'+soil.settling+' min⁻¹</span><small>都是教学假设，不能只归因于颗粒大小。</small>';
    const practice=M.PRACTICES[p.practice],info=M.PRACTICE_INFO[p.practice];
    $('practice-summary').textContent=(p.practice==='none'?'无治理措施':info.group+' · '+practice.label)+' · 查看作用';
    $('practice-detail').innerHTML='<strong>'+info.group+(p.practice==='none'?'':' · '+practice.label)+'</strong><span>'+info.detail+'</span>'+
      (p.practice==='none'?'':'<small>教学倍率：入渗 ×'+practice.infiltration+'，出流 ×'+practice.routing+'，雨滴剥离 ×'+practice.splash+'，水流剥离 ×'+practice.flow+'，沉降 ×'+practice.settling+'。</small>');
    const horizontal=20*Math.cos(p.slope*Math.PI/180);
    $('slope-length').textContent='实际坡长固定20.0 m → 水平投影约 '+fmt(horizontal,1)+' m；投影面积约 '+fmt(horizontal*5,1)+' m²。';
    $('slope-warning').hidden=p.slope!==0;
    $('steep-warning').hidden=p.slope<=45;
    $('cover-warning').hidden=p.cover<100;
    if (!current) $('scene-soil').textContent = sceneCaption(p);
    updateSceneInfo();
  }
  function clearCurrent() {
    current = null; currentRecord=null; renderNotebook(); currentIndex = playbackFloat = 0; playing = false;
    $('play-pause').disabled = true; $('timeline').disabled = true; $('timeline').value = 0;
    $('explain-result').disabled = true; $('run-status').textContent = '条件已更新'; $('run-status').classList.remove('running');
    $('pending-note').textContent = '新条件尚未运行，已有结果保留在对照分析中。';
    ['runoff','sediment','infiltration','detachment'].forEach(k => $('metric-'+k).textContent = '—');
    $('scenario-impact').hidden=true;$('scenario-impact').innerHTML='';
    $('elapsed').textContent = '0.0 min'; $('end-time').textContent = '—'; $('chart-label').textContent = '运行后生成 · 跟随回放进度';
    $('tutor-insight').innerHTML = '<p>条件已更新。先作出新的预测，再运行实验。</p>';
    updateLabels(); drawCharts(); drawLandscape(0);
  }
  function result(record) { return record.result; }
  function storageStatus(text,bad){$('storage-status').textContent=text;$('storage-status').classList.toggle('warning',!!bad);}
  function persist(){
    if(exampleSession)return Promise.resolve();
    clearTimeout(draftTimer);draftTimer=null;if(ready)pendingSave=true;
    if(sharedMode){storageStatus('分享副本的改动只保留在当前页面；请导出 HTML 或 JSON 保存。');return Promise.resolve();}
    const revision=++saveRevision;
    if(!storage){storageStatus('本次仅保存在页面内，请导出 JSON 备份。',true);return Promise.resolve();}
    const state=JSON.parse(JSON.stringify({...R.encode(records),draft}));
    storageStatus('正在保存到当前浏览器……');
    saveQueue=saveQueue.catch(()=>{}).then(()=>storage.write(state)).then(()=>{
      if(revision===saveRevision&&!draftTimer){pendingSave=false;storageStatus('已保存到'+storage.name+' · 不自动跨设备同步');}
    }).catch(err=>{
      if(err?.message?.includes('其他标签页')){storageStatus(err.message,true);toast(err.message);return;}
      storageStatus('保存失败，页面中仍保留结果；请立即导出 JSON 备份。',true);
      toast('本地保存失败，请导出 JSON；不要关闭当前页面。');
    });
    return saveQueue;
  }
  async function restore(){
    const embedded=$('shared-records');
    if(embedded){
      sharedMode=true;$('shared-banner').hidden=false;
      $('example-shortcuts').hidden=true;
      try{
        records=R.decode(JSON.parse(embedded.textContent)).records.filter(r=>!r.deletedAt);
        selected=new Set(records.slice(0,9).map(r=>r.id));
        if(records[0])draft={question:records[0].notes.question,prediction:records[0].notes.prediction,group:records[0].group};
      }catch(err){$('shared-message').textContent='附带记录无法读取：'+err.message;}
      $('research-question').value=draft.question;$('prediction').value=draft.prediction;$('project-name').value=draft.group;
      await persist();return;
    }
    try{
      storage=await window.SoilStorage.open();
      let data=await storage.read(),old=false;
      if(!data){const raw=localStorage.getItem('geo-soil-lab-v2');if(raw){data=JSON.parse(raw);old=true;}}
      if(data){
        const decoded=R.decode(data);records=decoded.records;
        draft={question:R.notes(data.draft).question,prediction:R.notes(data.draft).prediction,group:W.clean(data.draft?.group)};
        if(old||decoded.migrated){await persist();toast('旧参数已恢复并标注来源；旧版数据未覆盖。');}
        else storageStatus('已载入'+storage.name+'中的结果快照 · 不自动跨设备同步');
      }else storageStatus('记录将保存在'+storage.name+' · 建议定期备份');
    }catch(err){console.warn('本地记录恢复失败：'+err.message);storage=null;storageStatus('本地存储无法读取，原数据未覆盖；本次请导出 JSON 保存。',true);}
    $('research-question').value=draft.question;$('prediction').value=draft.prediction;$('project-name').value=draft.group;
  }
  function addRecord(p,label,note,parentId,batch){
    const r=R.create(p,label||'自由实验 '+(records.length+1),note||draft,parentId);
    r.group=draft.group;r.batchId=batch?.id||r.id;r.batchLabel=batch?.label||'自由实验 · '+new Date(r.created).toLocaleString('zh-CN');
    records.unshift(r);resetFilters();return r;
  }
  function renderNotebook(){
    $('notebook-context').textContent=currentRecord?'正在记录：'+currentRecord.label:'运行或回放一条实验后，在这里填写解释。';
    for(const k of ['observation','evidence','explanation','nextStep']){
      $('note-'+k).disabled=!currentRecord;$('note-'+k).value=currentRecord?.notes[k]||'';
    }
    $('save-notes').disabled=!currentRecord;
    $('saved-prediction').textContent=currentRecord?'实验前预测：'+(currentRecord.notes.prediction||'本组未填写'):'预测会随下一次运行保存。';
    $('saved-question').textContent=currentRecord?'研究问题：'+(currentRecord.notes.question||'本组未填写'):'';
  }
  function saveNotes(){
    if(!currentRecord)return;
    for(const k of ['observation','evidence','explanation','nextStep'])currentRecord.notes[k]=$('note-'+k).value.slice(0,3000);
    persist();renderRecords();toast('笔记已更新，本地保存状态见页面底部。');
  }
  function analyze(list){
    if(new Set(list.map(R.configuration)).size>1)return {summary:'所选记录的模型版本或计算配置不同。可以比较数值，但不能把差异仅归因于实验条件。',observations:[],questions:['先按当前模型另存重算，再用同版本、同配置的记录设置对照。'],warnings:['保留原始结果；本次不生成跨版本的因果解释。']};
    return T.analyze(list.map(result));
  }
  function attachResult(r, autoplay) {
    currentRecord=r; renderNotebook(); current = result(r); currentIndex = playbackFloat = 0; playing = !!autoplay && !reduced;
    setParams(current.params);
    if(current.metadata.version!==M.VERSION)$('slope-length').textContent='旧版记录：使用原模型的坡面几何与固定覆盖假设；可另存重算生成当前模型记录。';
    $('timeline').max = current.series.length-1; $('timeline').value=0; $('timeline').disabled=false;
    $('play-pause').disabled=false; $('explain-result').disabled=false;
    $('end-time').textContent = fmt(current.series.at(-1).time,0)+' min';
    $('scene-soil').textContent = sceneCaption(current.params);
    $('pending-note').textContent=exampleSession?'正在回放教学示例。':'结果已加入记录；本地保存状态见页面底部。';
    $('tutor-insight').innerHTML='<p>本场降雨持续 '+current.params.duration+' 分钟，随后继续计算 '+current.metadata.recessionMinutes+' 分钟退水。</p><p>观察曲线何时开始上升，再尝试解释变化。</p>'+
      (current.metadata.version!==M.VERSION?'<p>这是旧模型的原始快照，当前新增的坡长、扰动和治理措施没有参与这条记录的计算。</p>':'');
    renderScenarioImpact();
    if (!playing) currentIndex=playbackFloat=current.series.length-1;
    updatePlayback();
  }
  function updatePlayback() {
    if(!current) return;
    currentIndex = Math.max(0,Math.min(current.series.length-1,Math.floor(playbackFloat)));
    const s = current.series[currentIndex];
    $('timeline').value = currentIndex; $('elapsed').textContent=fmt(s.time,1)+' min';
    ['runoff','sediment','infiltration','detachment'].forEach(k => $('metric-'+k).textContent=fmt(s[k]));
    $('play-pause').textContent = playing ? 'Ⅱ' : '▶';
    $('play-pause').setAttribute('aria-label',playing?'暂停过程回放':'播放过程回放');
    const end = currentIndex===current.series.length-1;
    $('run-status').textContent = end ? '回放完成' : (s.time<current.params.duration?'降雨阶段':'退水阶段')+(playing?' · 回放中':' · 已暂停');
    $('run-status').classList.toggle('running',playing);
    $('chart-label').textContent='截至 '+fmt(s.time,1)+' min · '+(end?'含 '+current.metadata.recessionMinutes+' min退水':'过程回放');
    updateSceneInfo();
    drawCharts(); drawLandscape(0);
  }
  function renderScenarioImpact(){
    const box=$('scenario-impact'),p=current?.params;
    if(!current||current.metadata.version!==M.VERSION||(!p.practice||p.practice==='none')&&(!p.disturbance||p.disturbance==='none')){box.hidden=true;box.innerHTML='';return;}
    const opts={dtSeconds:current.metadata.dtSeconds,sampleSeconds:current.metadata.sampleSeconds,recessionMinutes:current.metadata.recessionMinutes};
    const rows=[];
    function card(title,baseline,condition){
      const measures=[['坡底径流','runoff','mm'],['坡底泥沙','sediment','g/m²'],['坡面剥离','detachment','g/m²']];
      const cells=measures.map(([label,key,unit])=>{
        const old=baseline.totals[key],now=current.totals[key],ratio=old>1e-9?Math.abs((now-old)/old*100):null;
        const change=Math.abs(now-old)<1e-9?'持平':ratio===null?'基准为0，不计算比例':(now<old?'减少 ':'增加 ')+fmt(ratio,1)+'%';
        return '<div><span>'+label+'</span><strong>'+fmt(old)+' → '+fmt(now)+' <small>'+unit+'</small></strong><em>'+change+'</em></div>';
      }).join('');
      rows.push('<article><h3>'+title+'</h3><p>'+condition+'</p><div class="impact-measures">'+cells+'</div></article>');
    }
    if(p.practice!=='none')card(practiceName(p)+'的模拟效果',M.simulate({...p,practice:'none'},opts),'只改变治理措施；人为扰动、土壤、坡度、雨和覆盖率相同。');
    if(p.disturbance!=='none')card(M.DISTURBANCES[p.disturbance].label+'的模拟影响',M.simulate({...p,disturbance:'none'},opts),'只改变扰动强度；治理措施和其他条件相同。');
    box.hidden=false;box.innerHTML='<div class="panel-heading"><h2>同条件模拟对照</h2><span class="mode-badge">当前模型计算</span></div><div class="impact-list">'+rows.join('')+'</div><p class="impact-note">箭头左侧是即时计算的单因素基准，右侧是当前保存的结果。仅考虑坡面水蚀；基准未自动加入实验记录，百分比不是现实工程成效。</p>';
  }
  function runBatch(task) {
    if(records.length+task.runs.length>MAX_RECORDS) {toast('最多60条（含回收站），请先备份，再清理回收站以腾出容量。');return;}
    try {
      const taskNotes={...draft,question:task.question||$('question').value||draft.question};
      const batch={id:'batch-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8),label:task.title+' · '+new Date().toLocaleString('zh-CN')};
      const fresh = task.runs.map((p,i) => addRecord(p, task.title+' '+(i+1),taskNotes,null,batch));
      selected = new Set(fresh.map(r=>r.id)); persist(); attachResult(fresh[0],false); renderRecords(); showPage('compare');
      toast('已完成 '+task.runs.length+' 组实验，勾选记录可继续比较。');
    } catch(e) {toast('运行失败：'+e.message);}
  }
  function openExample(button) {
    const task = T.TASKS.find(item => item.id === button.dataset.example);
    const exampleRecords = task.runs.map(p => {
      const label = task.id === 'practice' ? practiceName(p) : disturbanceName(p);
      const record = R.create(p, label, {question:task.question});
      record.group = '教学示例';
      record.batchId = 'example-'+task.id;
      record.batchLabel = task.title;
      return record;
    });
    if(draftTimer)persist();
    exampleSession = {
      button, records, selected, filters, currentRecord, playbackFloat, cursorTime,
      params:params(), baseline:$('compare-baseline').value,
      measure:$('compare-measure').value, processMeasure:$('process-measure').value,
      status:$('run-status').textContent, note:$('pending-note').textContent,
      guidance:$('tutor-insight').innerHTML
    };
    records = exampleRecords.reverse();
    selected = new Set(records.map(r => r.id));
    resetFilters();
    cursorTime = 30;
    $('compare-measure').value = 'sediment';
    $('process-measure').value = 'discharge';
    document.body.classList.add('example-preview');
    document.querySelector('.controls').inert = true;
    $('example-shortcuts').hidden = true;
    $('example-title').textContent = task.title + ' · ' + records.length + ' 组';
    $('example-banner').hidden = false;
    $('replay-record').textContent = '回放示例';
    attachResult(records.at(-1), false);
    renderRecords();
    showPage('compare');
    $('leave-example').focus({preventScroll:true});
  }
  function leaveExample() {
    const previous = exampleSession;
    exampleSession = null;
    ({records, selected, filters, cursorTime} = previous);
    detailRecord = null;
    document.body.classList.remove('example-preview');
    document.querySelector('.controls').inert = false;
    $('example-shortcuts').hidden = false;
    $('example-banner').hidden = true;
    $('replay-record').textContent = '回放 / 编辑笔记';
    $('record-search').value = filters.query;
    $('record-view').value = filters.trash ? 'trash' : 'active';
    $('compare-measure').value = previous.measure;
    $('process-measure').value = previous.processMeasure;
    if(previous.currentRecord){
      attachResult(previous.currentRecord, false);
      playbackFloat = previous.playbackFloat;
      updatePlayback();
    }else{
      setParams(previous.params);
      clearCurrent();
      $('run-status').textContent = previous.status;
    }
    $('pending-note').textContent = previous.note;
    $('tutor-insight').innerHTML = previous.guidance;
    showPage('lab');
    renderRecords();
    if([...$('compare-baseline').options].some(option=>option.value===previous.baseline)){
      $('compare-baseline').value = previous.baseline;
    }
    previous.button.focus({preventScroll:true});
  }
  function showPage(name) {
    if(!['lab','compare','guide'].includes(name)) return;
    page=name; document.querySelectorAll('.page').forEach(el=>el.classList.toggle('active',el.id==='page-'+name));
    document.querySelectorAll('[data-page]').forEach(el=>el.classList.toggle('active',el.dataset.page===name));
    if(name!=='lab') playing=false;
    window.scrollTo({top:0,behavior:'instant'});
    requestAnimationFrame(()=>{if(name==='compare') renderComparison(); if(name==='lab'){drawLandscape(0);updatePlayback();drawCharts();}});
  }
  function activeRecords(){return records.filter(r=>!r.deletedAt);}
  function selectedRecords(){return activeRecords().filter(r=>selected.has(r.id)).reverse();}
  function comparisonRecords(){const list=selectedRecords();return list.length<=9?list:[];}
  function visibleRecords(){return W.filter(records,filters);}
  function resetFilters(){
    filters={query:'',group:null,batch:'',trash:false};
    $('record-search').value='';$('filter-group').value='all';$('filter-batch').value='';$('record-view').value='active';
  }
  function renderFilters(){
    const source=records.filter(r=>!!r.deletedAt===filters.trash),groups=[...new Set(source.map(r=>r.group))].sort();
    $('filter-group').innerHTML='<option value="all">全部课题</option>'+groups.map(g=>'<option value="'+esc('group:'+g)+'">'+esc(g||'未分组')+'</option>').join('');
    if(filters.group!==null&&!groups.includes(filters.group))filters.group=null;
    $('filter-group').value=filters.group===null?'all':'group:'+filters.group;
    const batches=new Map(source.filter(r=>filters.group===null||r.group===filters.group).filter(r=>r.batchId).map(r=>[r.batchId,r.batchLabel]));
    $('filter-batch').innerHTML='<option value="">全部批次</option>'+[...batches].map(([id,label])=>'<option value="'+esc(id)+'">'+esc(label)+'</option>').join('');
    if(!batches.has(filters.batch))filters.batch='';$('filter-batch').value=filters.batch;
    $('project-options').innerHTML=[...new Set(activeRecords().map(r=>r.group).filter(Boolean))].sort().map(g=>'<option value="'+esc(g)+'"></option>').join('');
  }
  function renderRecords(){
    renderFilters();const visible=visibleRecords(),active=activeRecords();
    $('record-count').textContent=active.length;
    $('empty-records').hidden=!!visible.length;
    $('empty-records-title').textContent=records.length?'没有匹配的记录':'你的第一份实验记录，从这里开始。';
    $('filter-summary').textContent='显示 '+visible.length+' 条 · 使用中 '+active.length+' 条 · 回收站 '+(records.length-active.length)+' 条（共用60条容量）';
    $('records-body').innerHTML=visible.map(r=>{
      const p=r.params,t=result(r).totals,trash=!!r.deletedAt;
      const editActions = exampleSession ? '' : trash
        ? '<button class="table-button" data-restore="'+esc(r.id)+'">恢复</button><button class="table-button delete" data-purge="'+esc(r.id)+'">永久删除</button>'
        : '<button class="table-button delete" data-delete="'+esc(r.id)+'">移入回收站</button>';
      const origin = exampleSession ? '教学示例' : r.group || '未分组';
      const batch = exampleSession ? '模型对照' : r.batchLabel || '旧记录 · 无批次';
      return '<tr class="'+(selected.has(r.id)?'selected':'')+'"><td>'+(trash?'—':'<input type="checkbox" data-select="'+esc(r.id)+'" '+(selected.has(r.id)?'checked':'')+' aria-label="选择'+esc(r.label)+'">')+'</td><td><strong>'+esc(r.label)+'</strong><small class="record-group">'+esc(origin)+'</small><small>'+esc(batch)+'</small><small>'+esc(r.legacy?'旧参数恢复 · '+r.version:r.version)+'</small></td><td>'+M.SOILS[p.soil].label+'</td><td>'+p.slope+'</td><td>'+p.rain+'</td><td>'+p.duration+'</td><td>'+p.cover+'</td><td>'+disturbanceName(p)+'</td><td>'+practiceName(p)+'</td><td>'+fmt(t.runoff)+'</td><td>'+fmt(t.sediment)+'</td><td><button class="table-button" data-detail="'+esc(r.id)+'">详情</button>'+editActions+'</td></tr>';
    }).join('');
    $('select-visible').disabled=!visible.length||filters.trash;
    $('bulk-trash').disabled=$('apply-group').disabled=!selectedRecords().length;
    $('undo-delete').disabled=!undoIds.some(id=>records.some(r=>r.id===id&&r.deletedAt));
    renderComparison();
  }
  function discard(ids){
    undoIds=ids.filter(id=>records.some(r=>r.id===id&&!r.deletedAt));
    records=W.moveToTrash(records,undoIds);
    for(const id of undoIds)selected.delete(id);
    if(currentRecord&&undoIds.includes(currentRecord.id))clearCurrent();
    persist();renderRecords();toast('已移入回收站，可撤销或稍后恢复。');
  }
  function restoreRecords(ids){
    records=W.restore(records,ids);undoIds=undoIds.filter(id=>!ids.includes(id));persist();renderRecords();toast('记录已恢复，可在“使用中”查看。');
  }
  function guidanceHTML(analysis) {
    return '<p>'+esc(analysis.summary)+'</p>'+analysis.warnings.map(s=>'<p class="warning">'+esc(s)+'</p>').join('')+
      (analysis.observations.length?'<ul>'+analysis.observations.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>':'')+
      (analysis.questions.length?'<p><b>继续追问</b></p><ul>'+analysis.questions.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>':'');
  }
  function renderComparison() {
    const chosen=selectedRecords(),list=comparisonRecords(); $('selection-label').textContent='已选择 '+chosen.length+' 条 · 图表最多同时比较9组';
    $('export-all').disabled=!activeRecords().length; $('export-json').disabled=!records.length; $('export-report').disabled=!list.length;
    $('export-html').disabled=!chosen.length;$('export-chart').disabled=!list.length;
    $('comparison-insight').innerHTML=list.length?guidanceHTML(analyze(list)):'<p class="muted">选择至少两组记录，检查条件，再比较结果。</p>';
    if(list.some(r=>result(r).metadata.recessionTruncated)) $('comparison-insight').innerHTML+='<p class="warning">部分实验在各自计算终点仍有地表水或悬移泥沙。这里比较的是截至计算结束的累计输出，并非无限时间后的最终输出；剩余量见记录详情。</p>';
    $('export-selected').disabled=!chosen.length;
    if(chosen.length>9)$('comparison-insight').innerHTML='<p class="warning">已选超过9条，图表与报告暂不生成。可以批量分组、移入回收站或导出 HTML / JSON；减少勾选即可恢复分析。</p>';
    const baseline=$('compare-baseline').value;
    $('compare-baseline').innerHTML=list.map((r,i)=>'<option value="'+esc(r.id)+'">组'+(i+1)+' · '+esc(r.label)+'</option>').join('');
    if(list.some(r=>r.id===baseline))$('compare-baseline').value=baseline;
    $('compare-baseline').disabled=!list.length;
    if(page==='compare'){drawComparison(list);drawProcess(list);}
    renderDifferences(list);renderReadings(list);
  }
  function openDetail(r) {
    detailRecord=r; const a=result(r),t=a.totals,p=a.params;
    $('record-dialog-title').textContent=r.label;
    const rows=[['课题 / 批次',(r.group||'未分组')+' / '+(r.batchLabel||'无批次')],['状态',r.deletedAt?'回收站（可恢复）':'使用中'],['土壤预设',M.SOILS[p.soil].label],['坡度 / 雨强 / 历时 / 初始覆盖',p.slope+'° / '+p.rain+' mm/h / '+p.duration+' min / '+p.cover+'%'],['人为扰动 / 治理措施',disturbanceName(p)+' / '+practiceName(p)],['实际坡长 / 水平投影',a.metadata.slopeLengthM?fmt(a.metadata.slopeLengthM,2)+' m / '+fmt(a.metadata.horizontalLengthM,2)+' m':'旧模型几何'],['结束有效覆盖',Number.isFinite(t.effectiveCover)?fmt(t.effectiveCover,2)+'%（减少 '+fmt(t.coverLoss,2)+' 个百分点）':'旧模型固定为 '+p.cover+'%'],['统计截至',fmt(a.series.at(-1).time,1)+' min（降雨后 '+a.metadata.recessionMinutes+' min）'],['降雨 / 入渗',fmt(t.rainfall)+' / '+fmt(t.infiltration)+' mm'],['坡底累计径流',fmt(t.runoff)+' mm（'+fmt(t.runoff*a.metadata.areaM2,1)+' L）'],['坡底输出泥沙',fmt(t.sediment)+' g/m²（'+fmt(t.sediment*a.metadata.areaM2,1)+' g）'],['坡面剥离 / 坡内沉积',fmt(t.detachment)+' / '+fmt(t.deposition)+' g/m²'],['开始产流',t.runoffStart===null?'本次未产流':fmt(t.runoffStart,2)+' min'],['峰值出流强度',fmt(t.peakDischarge,2)+' mm/h'],['剩余地表水 / 悬移存量',fmt(t.surfaceWater,4)+' mm / '+fmt(t.suspended,4)+' g/m²']];
    $('record-detail').innerHTML='<div class="table-scroll"><table><tbody>'+rows.map(x=>'<tr><td>'+esc(x[0])+'</td><td>'+esc(x[1])+'</td></tr>').join('')+'</tbody></table></div><div class="balance">水量收支残差 '+a.balance.water.toExponential(2)+' mm<br>泥沙收支残差 '+a.balance.sediment.toExponential(2)+' g/m²</div><p>模型版本：'+esc(r.version)+'。结果为教学模拟，参数未经实测校准。'+(a.metadata.recessionTruncated?'本组在计算结束时仍有剩余水沙，不能把累计输出当作无限时间后的最终总量。':'')+'</p>';
    $('record-detail').innerHTML+='<p class="snapshot-origin">'+esc(r.legacy?r.legacy.reason:'完整结果快照：回放和导出均使用保存的数值，不自动重算。')+'</p>'+
      (r.parentId?'<p>来源记录：'+esc(r.parentId)+'</p>':'')+
      (r.legacy?.originalTotals?'<details><summary>旧备份原有汇总值（保留原文）</summary><pre>'+esc(JSON.stringify(r.legacy.originalTotals,null,2))+'</pre></details>':'')+
      '<div class="note-readout">'+R.NOTE_KEYS.map((k,i)=>'<p><b>'+['研究问题','实验前预测','观察','证据','解释','下一步'][i]+'</b><br>'+esc(r.notes[k]||'未填写')+'</p>').join('')+'</div>';
    $('record-label').value=r.label;$('record-project').value=r.group;
    $('rename-record').disabled=$('recompute-record').disabled=$('replay-record').disabled=!!r.deletedAt;
    $('record-dialog').showModal();
  }
  function download(name,text,type) {
    const url=URL.createObjectURL(new Blob([text],{type:type||'text/plain;charset=utf-8'})),a=document.createElement('a');
    a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function csvCell(v) {let s=String(v??'');if(typeof v==='string'&&/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
  function csv(rows){return '\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n');}
  function exportAll() {
    if(!records.length)return;
    const head=['记录','课题','批次','模型版本','创建时间','土壤','坡度_deg','实际坡长_m','水平投影_m','投影面积_m2','雨强_mm_h','历时_min','初始覆盖_pct','结束有效覆盖_pct','人为扰动','治理措施','截至_min','降雨_mm','入渗_mm','径流_mm','输出泥沙_g_m2','剥离_g_m2','沉积_g_m2','剩余水_mm','悬移存量_g_m2','水收支残差_mm','泥沙收支残差_g_m2'];
    const rows=activeRecords().slice().reverse().map(r=>{const a=result(r),p=a.params,t=a.totals;return[r.label,r.group,r.batchLabel,r.version,r.created,M.SOILS[p.soil].label,p.slope,a.metadata.slopeLengthM??'',a.metadata.horizontalLengthM??'',a.metadata.areaM2??'',p.rain,p.duration,p.cover,t.effectiveCover??p.cover,disturbanceName(p),practiceName(p),a.series.at(-1).time,t.rainfall,t.infiltration,t.runoff,t.sediment,t.detachment,t.deposition,t.surfaceWater,t.suspended,a.balance.water,a.balance.sediment];});
    download('坡面水蚀_实验汇总.csv',csv([head,...rows]),'text/csv;charset=utf-8');
  }
  function exportSeries() {
    if(!detailRecord)return;const a=result(detailRecord),keys=['time','rainfall','infiltration','runoff','discharge','sediment','detachment','deposition','surfaceWater','suspended','effectiveCover','coverLoss'];
    const header=['时间_min','降雨_mm','入渗_mm','径流_mm','出流强度_mm_h','输出泥沙_g_m2','剥离_g_m2','沉积_g_m2','剩余水_mm','悬移存量_g_m2','有效覆盖_pct','覆盖减少_百分点'];
    const p=a.params,meta=[detailRecord.label,detailRecord.version,detailRecord.created,M.SOILS[p.soil].label,p.slope,a.metadata.slopeLengthM??'',a.metadata.horizontalLengthM??'',p.rain,p.duration,p.cover,disturbanceName(p),practiceName(p)];
    const metaHead=['记录','模型版本','创建时间','土壤','坡度_deg','实际坡长_m','水平投影_m','雨强_mm_h','历时_min','初始覆盖_pct','人为扰动','治理措施'];
    download('坡面水蚀_时间序列.csv',csv([[...metaHead,...header],...a.series.map(s=>[...meta,...keys.map(k=>s[k])])]),'text/csv;charset=utf-8');
  }
  function exportReport(){
    const list=selectedRecords();if(!list.length)return;const analysis=analyze(list);
    const lines=['# 水土流失虚拟实验记录（仅考虑坡面水蚀）','','说明：未校准教学模型；不计算风蚀、重力侵蚀或沟蚀。以下使用保存的结果快照，未重新计算。','','## 实验条件与结果','','|组别|模型版本|土壤|坡度°|实际坡长m|水平投影m|雨强mm/h|历时min|初始覆盖%|结束有效覆盖%|人为扰动|治理措施|径流mm|输出泥沙g/m²|峰值mm/h|截至min|','|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|'];
    list.forEach((r,i)=>{const a=result(r),p=a.params,t=a.totals;lines.push('|'+[i+1,r.version.replace(/\|/g,'/'),M.SOILS[p.soil].label,p.slope,a.metadata.slopeLengthM?fmt(a.metadata.slopeLengthM,1):'旧版',fmt(a.metadata.horizontalLengthM,1),p.rain,p.duration,p.cover,Number.isFinite(t.effectiveCover)?fmt(t.effectiveCover,1):p.cover,disturbanceName(p),practiceName(p),fmt(t.runoff),fmt(t.sediment),fmt(t.peakDischarge),fmt(a.series.at(-1).time,1)].join('|')+'|');});
    lines.push('','## 我的探究记录');
    list.forEach((r,i)=>{
      const a=result(r);lines.push('','### 组 '+(i+1)+' · '+r.label,'','记录ID：'+r.id,'创建时间：'+r.created,'课题：'+(r.group||'未分组'),'批次：'+(r.batchLabel||'无批次'),'模型版本：'+r.version,
        '来源：'+(r.legacy?r.legacy.reason:'完整计算快照')+(r.parentId?'；来源记录 '+r.parentId:''),
        '计算步长 '+a.metadata.dtSeconds+' s；采样 '+a.metadata.sampleSeconds+' s；退水 '+a.metadata.recessionMinutes+' min。',
        '剩余地表水 '+fmt(a.totals.surfaceWater,4)+' mm；悬移泥沙 '+fmt(a.totals.suspended,4)+' g/m²。',
        '水量收支残差 '+a.balance.water.toExponential(2)+' mm；泥沙收支残差 '+a.balance.sediment.toExponential(2)+' g/m²。');
      R.NOTE_KEYS.forEach((k,j)=>lines.push('','**'+['研究问题','实验前预测与理由','我的观察','支持判断的数据','可能机制及待验证之处','下一轮实验'][j]+'**',r.notes[k]||'（未填写）'));
    });
    lines.push('','## 规则指导（不是大模型回答）','',analysis.summary,'',...analysis.observations.map(x=>'- '+x),'',...analysis.warnings.map(x=>'- 注意：'+x),'','## 模型边界','','参数为教学假设，未经实测校准。实际坡长固定20 m，水平投影面积随坡度改变。人为扰动和治理措施的系数不代表真实工程效果。0°时可有雨滴剥离但模型没有横向排水出口；植被覆盖仅按雨强和出流压力作有上限的事件内衰减，不模拟生长或恢复。计算结束时可能仍有水沙存量，不代表无限时间后的最终输出。模型内的趋势不能代替真实观测证据。','','## 继续追问','',...analysis.questions.map(x=>'- '+x));
    download('水土流失_实验报告.md',lines.join('\n'),'text/markdown;charset=utf-8');
  }
  function exportBackup(list,name){download(name,JSON.stringify(R.encode(list)), 'application/json');if(sharedMode&&list.length>=activeRecords().length)pendingSave=false;}
  function canvasInfo(id){
    const canvas=$(id),rect=canvas.getBoundingClientRect();if(rect.width<1||rect.height<1)return null;
    const dpr=Math.min(window.devicePixelRatio||1,2),w=rect.width,h=rect.height;
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
    const c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);return {c,w,h};
  }
  function path(c,points,fill,stroke){c.beginPath();points.forEach((p,i)=>i?c.lineTo(...p):c.moveTo(...p));c.closePath();if(fill){c.fillStyle=fill;c.fill();}if(stroke){c.strokeStyle=stroke;c.stroke();}}
  function drawLandscape(clock) {
    const inf=canvasInfo('landscape');if(!inf)return;
    const {c,w,h}=inf,p=current?current.params:params(),s=current?current.series[currentIndex]:null;
    const compact=w<580,scale=Math.max(.72,Math.min(1.2,w/950));
    const sky=c.createLinearGradient(0,0,0,h);
    sky.addColorStop(0,'#dfeee9');sky.addColorStop(.58,'#eff3e8');sky.addColorStop(1,'#f8f5e9');
    c.fillStyle=sky;c.fillRect(0,0,w,h);
    c.fillStyle='rgba(139,177,156,.08)';c.beginPath();c.moveTo(0,h*.51);
    c.bezierCurveTo(w*.15,h*.42,w*.32,h*.53,w*.48,h*.46);
    c.bezierCurveTo(w*.7,h*.37,w*.82,h*.49,w,h*.41);c.lineTo(w,h);c.lineTo(0,h);c.fill();
    c.fillStyle='rgba(189,202,172,.09)';c.beginPath();c.moveTo(0,h*.64);
    c.bezierCurveTo(w*.19,h*.54,w*.35,h*.64,w*.56,h*.58);
    c.bezierCurveTo(w*.74,h*.53,w*.88,h*.62,w,h*.54);c.lineTo(w,h);c.lineTo(0,h);c.fill();

    const projectionRatio=current?.metadata?.horizontalLengthM/current?.metadata?.slopeLengthM||Math.cos(p.slope*Math.PI/180);
    const x1=w*.10,x2=x1+w*.625*projectionRatio,dx=w*(compact?.115:.105),dy=-h*.18;
    const frontY=h*(.63-.27*p.slope/60),endY=h*.665,depth=h*.165;
    const A=[x1,frontY],B=[x2,endY],C=[x2+dx,endY+dy],D=[x1+dx,frontY+dy];
    const topAt=(u,v)=>[x1+(x2-x1)*u+dx*v,frontY+(endY-frontY)*u+dy*v];
    const soilColors={
      sand:{top:['#e6d3a3','#c9aa73'],front:['#d0ae79','#af895b'],side:'#9e7953',line:'#8a6b49'},
      loam:{top:['#d8bb8d','#ae875c'],front:['#bb9466','#97734e'],side:'#825f42',line:'#76563e'},
      clay:{top:['#dca989','#b67b61'],front:['#bb8063','#965f4c'],side:'#855344',line:'#754a3c'}
    },sc=soilColors[p.soil];
    c.fillStyle='rgba(67,83,64,.11)';c.beginPath();c.ellipse(w*.48,h*.865,w*.39,h*.055,-.025,0,Math.PI*2);c.fill();
    const front=c.createLinearGradient(0,frontY,0,endY+depth);
    front.addColorStop(0,sc.front[0]);front.addColorStop(1,sc.front[1]);
    path(c,[A,B,[B[0],B[1]+depth],[A[0],A[1]+depth]],front);
    path(c,[B,C,[C[0],C[1]+depth],[B[0],B[1]+depth]],sc.side);
    const top=c.createLinearGradient(D[0],D[1],B[0],B[1]);
    top.addColorStop(0,sc.top[0]);top.addColorStop(1,sc.top[1]);
    path(c,[A,B,C,D],top);
    c.strokeStyle='rgba(248,223,174,.57)';c.lineWidth=1.4*scale;c.beginPath();c.moveTo(...A);c.lineTo(...D);c.lineTo(...C);c.stroke();
    c.save();c.beginPath();c.moveTo(...A);c.lineTo(...B);c.lineTo(...C);c.lineTo(...D);c.closePath();c.clip();
    for(let i=0;i<26;i++){
      const pt=topAt(.04+((i*43)%89)/98,.05+((i*37)%83)/92),radius=(12+i%5*5)*scale;
      const earth=c.createRadialGradient(pt[0],pt[1],0,pt[0],pt[1],radius);
      earth.addColorStop(0,i%3?'rgba(89,64,42,.09)':'rgba(255,228,174,.2)');
      earth.addColorStop(1,'rgba(89,64,42,0)');
      c.fillStyle=earth;c.beginPath();c.ellipse(pt[0],pt[1],radius*1.8,radius*.64,.22,0,Math.PI*2);c.fill();
    }
    c.restore();
    c.lineWidth=1.3;c.strokeStyle='rgba(87,62,39,.25)';
    c.beginPath();c.moveTo(...A);c.lineTo(...B);c.lineTo(...C);c.stroke();
    c.strokeStyle='rgba(83,58,40,.19)';c.lineWidth=1;
    for(let layer=1;layer<4;layer++){const t=layer/4;c.beginPath();c.moveTo(A[0],A[1]+depth*t);c.quadraticCurveTo(w*.43,frontY+(endY-frontY)*.5+depth*(t+.06),B[0],B[1]+depth*t);c.stroke();}
    for(let i=0;i<130;i++){
      const u=((i*71+13)%137)/137,t=((i*43+7)%131)/131;
      const x=x1+(x2-x1)*u,y=frontY+(endY-frontY)*u+depth*(.1+t*.84);
      c.fillStyle=i%4?'rgba(76,54,39,.17)':'rgba(255,229,179,.44)';
      c.beginPath();c.ellipse(x,y,(.8+i%3*.45)*scale,(.6+i%2*.4)*scale,0,0,Math.PI*2);c.fill();
    }
    for(let i=0;i<90;i++){
      const u=((i*61+23)%97)/97,v=((i*37+17)%101)/101,P=topAt(u,v);
      c.fillStyle=i%3?'rgba(106,78,53,.15)':'rgba(255,241,200,.3)';
      c.beginPath();c.arc(P[0],P[1],(.45+i%3*.25)*scale,0,Math.PI*2);c.fill();
    }
    for(let i=0;i<42;i++){
      const u=.045+((i*47+13)%89)/100,v=.055+((i*29+9)%83)/94,pt=topAt(u,v);
      const rx=(1.7+i%4*.55)*scale,ry=(.7+i%3*.23)*scale;
      c.fillStyle=i%5?'rgba(91,65,42,.18)':'rgba(245,213,160,.28)';
      c.beginPath();c.ellipse(pt[0],pt[1],rx,ry,.13,0,Math.PI*2);c.fill();
      c.fillStyle='rgba(255,230,178,.23)';c.beginPath();c.ellipse(pt[0]-rx*.3,pt[1]-ry*.55,rx*.45,ry*.35,.13,0,Math.PI*2);c.fill();
    }
    if(p.disturbance&&p.disturbance!=='none'){
      const heavy=p.disturbance==='heavy',patches=heavy?9:4;
      c.save();c.beginPath();c.moveTo(...A);c.lineTo(...B);c.lineTo(...C);c.lineTo(...D);c.closePath();c.clip();
      for(let i=0;i<patches;i++){
        const u=.11+((i*43+7)%73)/92,v=.1+((i*29+13)%73)/89,pt=topAt(u,v);
        const rx=(heavy?15:10)+(i%3)*2.7,ry=(heavy?6:4)+(i%2)*1.3;
        const compacted=c.createRadialGradient(pt[0],pt[1],1,pt[0],pt[1],rx*scale);
        compacted.addColorStop(0,heavy?'rgba(91,61,42,.3)':'rgba(103,73,48,.2)');
        compacted.addColorStop(1,'rgba(91,61,42,0)');
        c.fillStyle=compacted;c.beginPath();c.ellipse(pt[0],pt[1],rx*1.6*scale,ry*1.4*scale,(i%3-1)*.12,0,Math.PI*2);c.fill();
        for(let j=0;j<(heavy?3:2);j++){
          const x=pt[0]+((j*7+i*3)%13-6)*scale,y=pt[1]+((j*3+i)%5-2)*scale;
          c.fillStyle='rgba(98,70,45,.34)';c.beginPath();c.ellipse(x,y,(1.6+j*.5)*scale,(.65+j*.2)*scale,.2,0,Math.PI*2);c.fill();
          c.strokeStyle='rgba(244,213,161,.28)';c.lineWidth=.8*scale;
          c.beginPath();c.moveTo(x-2*scale,y-1*scale);c.lineTo(x+1*scale,y-1.5*scale);c.stroke();
        }
        if(heavy&&i%2===0){
          c.strokeStyle='rgba(72,49,34,.34)';c.lineWidth=.9*scale;
          c.beginPath();c.moveTo(pt[0]-4*scale,pt[1]);c.lineTo(pt[0]-1*scale,pt[1]+1.8*scale);
          c.lineTo(pt[0]+2*scale,pt[1]+.5*scale);c.lineTo(pt[0]+5*scale,pt[1]+2.6*scale);c.stroke();
        }
      }
      c.restore();
    }
    if(p.practice==='contour'||p.practice==='terrace'){
      for(const u of [.27,.53,.79]){
        const points=[];for(let i=0;i<=24;i++){const v=.05+i*.0375;points.push(topAt(u+.009*Math.sin(v*17+u*13),v));}
        c.lineCap='round';c.lineJoin='round';
        c.strokeStyle='rgba(78,58,39,.34)';c.lineWidth=(p.practice==='terrace'?8:4)*scale;
        c.beginPath();points.forEach((pt,i)=>i?c.lineTo(...pt):c.moveTo(...pt));c.stroke();
        c.strokeStyle=p.practice==='terrace'?'rgba(211,181,133,.9)':'rgba(105,126,76,.76)';
        c.lineWidth=(p.practice==='terrace'?5:2.4)*scale;c.stroke();
        if(p.practice==='terrace'){c.strokeStyle='rgba(249,225,174,.42)';c.lineWidth=1.2*scale;c.beginPath();points.forEach((pt,i)=>i?c.lineTo(pt[0]-2*scale,pt[1]-2*scale):c.moveTo(pt[0]-2*scale,pt[1]-2*scale));c.stroke();}
      }
      c.lineCap='butt';
    }
    if(p.practice==='fishpit'){
      for(let i=0;i<20;i++){
        const u=.16+(i%5)*.165+(Math.floor(i/5)%2)*.045,v=.14+Math.floor(i/5)*.22,pt=topAt(u,v);
        c.fillStyle='rgba(79,55,36,.28)';c.beginPath();c.ellipse(pt[0],pt[1],5.5*scale,2.6*scale,-.1,0,Math.PI*2);c.fill();
        c.strokeStyle='rgba(237,207,155,.64)';c.lineWidth=1.5*scale;c.beginPath();c.ellipse(pt[0],pt[1]+1*scale,6*scale,2.9*scale,-.1,.07,Math.PI*.97);c.stroke();
      }
    }
    if(p.practice==='conservation'){
      c.strokeStyle='rgba(107,93,61,.44)';c.lineWidth=1.15*scale;
      for(let i=0;i<76;i++){const pt=topAt(.06+((i*41)%83)/93,.07+((i*29)%73)/82);c.beginPath();c.moveTo(pt[0]-2*scale,pt[1]-1*scale);c.lineTo(pt[0]+2*scale,pt[1]+.7*scale);c.stroke();}
    }
    const visualCover=Number.isFinite(s?.effectiveCover)?s.effectiveCover:p.cover;
    const planted=Math.round(visualCover*.68);
    for(let i=0;i<planted;i++){
      const u=.045+(((i*47+11)%101)/101)*.9,v=.08+(((i*29+7)%97)/97)*.84;
      const [x,y]=topAt(u,v),gh=(8+(i%5)*1.8)*scale;
      c.fillStyle='rgba(65,72,43,.17)';c.beginPath();c.ellipse(x,y+1*scale,4.4*scale,1.6*scale,0,0,Math.PI*2);c.fill();
      for(let blade=-2;blade<=2;blade++){
        const spread=blade*2.8*scale,tipX=x+spread+(i%3-1)*.7*scale;
        const tipY=y-gh*(.58+(4-Math.abs(blade))*.1);
        c.fillStyle=['#66874e','#4c7548','#376b42','#5c824d','#7d9859'][(blade+2+i)%5];
        c.beginPath();c.moveTo(x,y);c.quadraticCurveTo(x+spread*.35,y-gh*.5,tipX,tipY);
        c.quadraticCurveTo(x+spread*.55,y-gh*.49,x+(.6+blade*.08)*scale,y);c.closePath();c.fill();
      }
    }
    if(p.practice==='buffer'||p.practice==='revegetation'){
      const count=p.practice==='buffer'?45:64;
      for(let i=0;i<count;i++){
        const u=p.practice==='buffer'?.86+((i*17)%19)/160:.07+((i*47)%83)/96;
        const v=.07+((i*31)%83)/93,pt=topAt(u,v),size=(3+i%4)*scale;
        c.fillStyle=i%4?'rgba(73,117,65,.78)':'rgba(115,143,74,.8)';
        c.beginPath();c.ellipse(pt[0],pt[1]-size*.6,size*.82,size*.5,-.3,0,Math.PI*2);c.fill();
        c.beginPath();c.ellipse(pt[0]+size*.55,pt[1]-size*.95,size*.65,size*.36,.3,0,Math.PI*2);c.fill();
      }
    }
    c.lineCap='butt';
    if(s&&s.surfaceWater>.001){
      c.save();c.beginPath();c.moveTo(...A);c.lineTo(...B);c.lineTo(...C);c.lineTo(...D);c.closePath();c.clip();
      for(let i=0;i<12;i++){
        const pt=topAt(.12+((i*53)%79)/95,.08+((i*37)%83)/100),radius=(9+i%5*5)*scale;
        const wet=c.createRadialGradient(pt[0],pt[1],1,pt[0],pt[1],radius);
        wet.addColorStop(0,'rgba(75,104,91,'+Math.min(.26,.08+s.surfaceWater*.012)+')');wet.addColorStop(1,'rgba(75,104,91,0)');
        c.fillStyle=wet;c.beginPath();c.ellipse(pt[0],pt[1],radius*2.1,radius,.16,0,Math.PI*2);c.fill();
      }
      c.restore();
    }

    const raining=!!(s&&s.time<p.duration&&p.rain>0);
    if(raining){
      const cloudX=w*(compact?.43:.41),cloudY=h*.145,cloudW=w*(compact?.15:.13);
      for(const [offset,top,width,height] of [[-.3,5,.42,23],[0,-2,.5,28],[.32,7,.4,21]]){
        const x=cloudX+cloudW*offset,y=cloudY+top*scale,r=cloudW*width;
        const mist=c.createRadialGradient(x,y,0,x,y,r);
        mist.addColorStop(0,'rgba(249,252,246,.84)');mist.addColorStop(.55,'rgba(232,242,235,.46)');mist.addColorStop(1,'rgba(225,239,233,0)');
        c.fillStyle=mist;c.beginPath();c.ellipse(x,y,r,height*scale,0,0,Math.PI*2);c.fill();
      }
      const drops=Math.round(14+p.rain*.25);
      c.strokeStyle='rgba(77,142,167,.57)';c.lineWidth=Math.max(1,1.15*scale);c.lineCap='round';
      for(let i=0;i<drops;i++){
        const x=w*(.12+(((i*79+17)%107)/107)*.69);
        const cycle=h*.39,y=h*.15+((i*41+(playing?clock*.105:0))%cycle);
        c.beginPath();c.moveTo(x,y);c.lineTo(x-3*scale,y+8*scale);c.stroke();
      }
      c.lineCap='butt';
    }
    if(s&&s.infiltration>.001){
      for(let i=0;i<4;i++){
        const u=.17+i*.18,mid=topAt(u,.15),x=mid[0],y=mid[1]+12*scale;
        c.strokeStyle='rgba(78,132,145,.8)';c.lineWidth=1.55*scale;c.beginPath();c.moveTo(x,y);c.lineTo(x,y+13*scale);c.moveTo(x-3*scale,y+9*scale);c.lineTo(x,y+13*scale);c.lineTo(x+3*scale,y+9*scale);c.stroke();
      }
      c.fillStyle='#476e70';c.font=(compact?9:10)*scale+'px "Microsoft YaHei", sans-serif';c.fillText('入渗',x1+10*scale,frontY+depth*.73);
    }
    if(s&&s.discharge>.001){
      const strength=Math.min(1,s.discharge/55);
      c.save();c.beginPath();c.moveTo(...A);c.lineTo(...B);c.lineTo(...C);c.lineTo(...D);c.closePath();c.clip();
      for(let j=0;j<24;j++){
        const u=.26+((j*31)%73)/97,v=.05+((j*17)%79)/88,pt=topAt(u,v),radius=(12+j%5*6)*scale;
        const film=c.createRadialGradient(pt[0],pt[1],0,pt[0],pt[1],radius);
        film.addColorStop(0,'rgba(65,109,104,'+(.1+.14*strength)+')');film.addColorStop(1,'rgba(65,109,104,0)');
        c.fillStyle=film;c.beginPath();c.ellipse(pt[0],pt[1],radius*2.2,radius*.65,.12,0,Math.PI*2);c.fill();
      }
      for(let j=0;j<32;j++){
        const u=.38+((j*37)%59)/98,v=.07+((j*23)%81)/91,pt=topAt(u,v);
        c.fillStyle=j%3?'rgba(222,205,160,'+(.2+.17*strength)+')':'rgba(103,78,55,.21)';
        c.beginPath();c.ellipse(pt[0],pt[1],(1+j%3*.7)*scale,(.55+j%2*.3)*scale,.15,0,Math.PI*2);c.fill();
      }
      c.restore();
    }
    // The open collector shares the entire B-C outlet edge with the soil plot.
    // Its long outside glass wall exposes illustrative water and sediment layers.
    const reach=w*(compact?.075:.09),lip=7*scale,tankDepth=h*.15;
    const O0=[B[0]+reach,B[1]+lip],O1=[C[0]+reach,C[1]+lip];
    const down=pt=>[pt[0],pt[1]+tankDepth];
    const B2=down(B),C2=down(C),O02=down(O0),O12=down(O1);
    c.fillStyle='rgba(44,70,64,.13)';c.beginPath();
    c.ellipse((O02[0]+O12[0])/2,(O02[1]+O12[1])/2+5*scale,
      reach+dx*.65,5*scale,-.04,0,Math.PI*2);c.fill();
    path(c,[B,C,O1,O0],'rgba(68,105,97,.49)');
    path(c,[[B[0]+3*scale,B[1]+1*scale],[C[0]+3*scale,C[1]+1*scale],
      [O1[0]-3*scale,O1[1]-1*scale],[O0[0]-3*scale,O0[1]-1*scale]],'rgba(39,82,80,.43)');
    path(c,[B,B2,O02,O0],'rgba(204,229,218,.45)');
    path(c,[O0,O1,O12,O02],'rgba(218,238,226,.47)');
    if(s&&s.runoff>.001){
      const fill=Math.min(.78,Math.max(.08,Math.sqrt(s.runoff/Math.max(1,p.rain*p.duration/60))*.82));
      const level=tankDepth*(1-fill);
      const Bw=[B[0],B[1]+level],Cw=[C[0],C[1]+level];
      const Ow0=[O0[0],O0[1]+level],Ow1=[O1[0],O1[1]+level];
      const water=c.createLinearGradient(0,O0[1]+level,0,O02[1]);
      water.addColorStop(0,'rgba(99,175,184,.81)');water.addColorStop(1,'rgba(48,119,131,.89)');
      path(c,[Ow0,Ow1,O12,O02],water);
      path(c,[Bw,Ow0,O02,B2],'rgba(73,139,142,.7)');
      path(c,[Bw,Cw,Ow1,Ow0],'rgba(167,221,221,.75)');
      c.strokeStyle='rgba(235,251,239,.76)';c.lineWidth=1.1*scale;
      c.beginPath();c.moveTo(...Ow0);c.lineTo(...Ow1);c.stroke();
      c.strokeStyle='rgba(242,255,248,.57)';c.lineWidth=.9*scale;
      for(let i=0;i<4;i++){
        const u=.19+i*.2,x=Bw[0]+dx*u+reach*.5,y=Bw[1]+dy*u+lip*.48;
        c.beginPath();c.ellipse(x,y,(3+i%2)*scale,1.1*scale,-.1,0,Math.PI);c.stroke();
      }
    }
    if(s&&s.sediment>.001){
      const mud=Math.min(tankDepth*.3,Math.max(4*scale,
        tankDepth*(.07+.18*Math.sqrt(s.sediment/Math.max(1,current.totals.sediment)))));
      const M0=[O0[0],O02[1]-mud],M1=[O1[0],O12[1]-mud];
      const MB=[B[0],B2[1]-mud];
      path(c,[M0,M1,O12,O02],'rgba(160,105,67,.94)');
      path(c,[MB,M0,O02,B2],'rgba(184,125,78,.92)');
      c.strokeStyle='rgba(237,190,130,.91)';c.lineWidth=1.15*scale;
      c.beginPath();c.moveTo(...M0);c.lineTo(...M1);c.stroke();
      for(let i=0;i<18;i++){
        const u=((i*7)%19)/19,x=O0[0]+dx*u,y=O02[1]+dy*u-mud*(.18+((i*11)%13)/18);
        c.fillStyle=i%3?'rgba(110,72,48,.51)':'rgba(240,194,134,.57)';
        c.beginPath();c.arc(x,y,(.45+i%3*.18)*scale,0,Math.PI*2);c.fill();
      }
    }
    path(c,[O0,O1,O12,O02],'rgba(233,250,236,.13)');
    c.strokeStyle='rgba(50,92,87,.82)';c.lineWidth=1.5*scale;
    c.beginPath();c.moveTo(...B);c.lineTo(...O0);c.lineTo(...O02);c.lineTo(...O12);
    c.lineTo(...O1);c.lineTo(...C);c.moveTo(...O0);c.lineTo(...O1);c.stroke();
    c.strokeStyle='rgba(248,255,245,.82)';c.lineWidth=1.2*scale;
    c.beginPath();c.moveTo(O0[0]+4*scale,O0[1]+4*scale);c.lineTo(O02[0]+4*scale,O02[1]-5*scale);c.stroke();
    c.font=(compact?8:10)*scale+'px "Microsoft YaHei", sans-serif';c.fillStyle='#4b746d';
    c.fillText('坡底集水盒',B[0]+reach*.45,O02[1]+15*scale);
    c.setLineDash([3*scale,4*scale]);c.strokeStyle='rgba(77,102,87,.62)';c.lineWidth=1*scale;
    c.beginPath();c.moveTo(x1,frontY+depth+4*scale);c.lineTo(x1+w*.12,frontY+depth+4*scale);c.stroke();c.setLineDash([]);
    c.fillStyle='#617966';c.fillText(p.slope+'°',x1+w*.055,frontY+depth+17*scale);
  }
  function lineChart(id,key,color){
    const inf=canvasInfo(id);if(!inf)return;const{c,w,h}=inf,L=32,R=8,top=14,bottom=23,pw=w-L-R,ph=h-top-bottom;
    const series=current?current.series:null,maxX=series?series.at(-1).time:45,maxY=series?Math.max(.01,...series.map(s=>s[key]))*1.12:1;
    c.font='8px "Microsoft YaHei"';c.textAlign='right';
    for(let i=0;i<=3;i++){const y=top+ph-i/3*ph;c.strokeStyle='#e6ebdf';c.lineWidth=1;c.beginPath();c.moveTo(L,y);c.lineTo(w-R,y);c.stroke();c.fillStyle='#89967d';c.fillText(series?fmt(maxY*i/3,maxY<1?2:1):'—',L-5,y+3);}
    c.textAlign='center';[0,.5,1].forEach(f=>c.fillText(Math.round(maxX*f)+(f===1?' min':''),L+pw*f,h-7));
    if(!series){c.fillStyle='#9da98f';c.fillText('等待实验数据',L+pw/2,top+ph/2);return;}
    const points=series.slice(0,currentIndex+1);c.strokeStyle=color;c.lineWidth=2;c.beginPath();points.forEach((s,i)=>{const x=L+s.time/maxX*pw,y=top+ph-s[key]/maxY*ph;i?c.lineTo(x,y):c.moveTo(x,y);});c.stroke();
    if(points.length){const last=points.at(-1);c.lineTo(L+last.time/maxX*pw,top+ph);c.lineTo(L,top+ph);c.closePath();c.fillStyle=color+'18';c.fill();}
    const stopX=L+current.params.duration/maxX*pw;c.setLineDash([3,3]);c.strokeStyle='#b6bda9';c.lineWidth=1;c.beginPath();c.moveTo(stopX,top);c.lineTo(stopX,top+ph);c.stroke();c.setLineDash([]);c.textAlign='right';c.fillStyle='#939f86';c.fillText('雨停',stopX-3,top+7);
  }
  function drawCharts(){if(page!=='lab')return;lineChart('runoff-chart','runoff','#588da1');lineChart('sediment-chart','sediment','#c47e49');}
  function drawComparison(list){
    const inf=canvasInfo('comparison-chart');if(!inf)return;const {c,w,h}=inf,key=$('compare-measure').value,L=48,R=20,top=25,bottom=30,pw=w-L-R,ph=h-top-bottom;
    const vals=list.map(r=>result(r).totals[key]),max=Math.max(1,...vals)*1.18;c.font='10px "Microsoft YaHei"';c.textAlign='right';
    for(let i=0;i<=4;i++){const y=top+ph-i/4*ph;c.strokeStyle='#e9edde';c.beginPath();c.moveTo(L,y);c.lineTo(w-R,y);c.stroke();c.fillStyle='#89977d';c.fillText(fmt(max*i/4,1),L-8,y+3);}
    if(!list.length){c.textAlign='center';c.fillStyle='#8e9b80';c.fillText('勾选实验记录后，比较图会显示在这里。',w/2,h/2);$('comparison-key').innerHTML='';return;}
    const slot=pw/list.length,bw=Math.min(50,slot*.6);
    vals.forEach((v,i)=>{const x=L+slot*(i+.5)-bw/2,bh=v/max*ph;c.fillStyle=colors[i];c.fillRect(x,top+ph-bh,bw,bh||1);c.textAlign='center';c.fillStyle='#617253';c.fillText(fmt(v,2),x+bw/2,top+ph-bh-8);c.fillStyle='#89977d';c.fillText('组 '+(i+1),x+bw/2,h-10);});
    $('comparison-key').innerHTML=list.map((r,i)=>'<span style="--key-color:'+colors[i]+'">组'+(i+1)+' · '+esc(r.label)+'</span>').join('');
  }
  function drawProcess(list,surface){
    const inf=surface||canvasInfo('process-chart');if(!inf)return;
    const {c,w,h}=inf,key=$('process-measure').value,L=52,Rr=24,top=32,bottom=36,pw=w-L-Rr,ph=h-top-bottom;
    const maxX=Math.max(1,...list.map(r=>result(r).series.at(-1).time));
    let maxY=1;for(const r of list)for(const s of result(r).series)maxY=Math.max(maxY,s[key]);maxY*=1.12;
    c.font='10px "Microsoft YaHei"';c.lineWidth=1;
    for(let i=0;i<=4;i++){
      const y=top+ph-i*ph/4;c.strokeStyle='#e3e9dc';c.beginPath();c.moveTo(L,y);c.lineTo(w-Rr,y);c.stroke();
      c.textAlign='right';c.fillStyle='#728369';c.fillText(fmt(maxY*i/4,1),L-8,y+3);
      c.textAlign='center';c.fillText(fmt(maxX*i/4,1),L+pw*i/4,h-15);
    }
    c.textAlign='left';c.fillText(key==='discharge'?'出流强度 mm/h':key==='sediment'?'累计输出泥沙 g/m²':'累计径流 mm',L,16);
    c.textAlign='right';c.fillText('时间 / min',w-Rr,16);
    if(!list.length){c.textAlign='center';c.fillText('选择记录后，在同一时间轴上观察变化',w/2,h/2);$('process-key').innerHTML='';return;}
    list.forEach((r,i)=>{
      const a=result(r),rainX=L+a.params.duration/maxX*pw;
      c.strokeStyle=colors[i]+'70';c.lineWidth=1;c.setLineDash([4,5]);c.beginPath();c.moveTo(rainX,top);c.lineTo(rainX,top+ph);c.stroke();c.setLineDash([]);
      c.strokeStyle=colors[i];c.lineWidth=2;c.beginPath();
      a.series.forEach((s,j)=>{const x=L+s.time/maxX*pw,y=top+ph-s[key]/maxY*ph;j?c.lineTo(x,y):c.moveTo(x,y);});c.stroke();
      if(a.totals.runoffStart!==null){
        const x=L+a.totals.runoffStart/maxX*pw,y=top+ph;
        path(c,[[x,y-7],[x-4,y],[x+4,y]],colors[i]);
      }
      const last=a.series.at(-1);c.fillStyle=colors[i];c.beginPath();c.arc(L+last.time/maxX*pw,top+ph-last[key]/maxY*ph,3,0,Math.PI*2);c.fill();
    });
    const cx=L+Math.min(maxX,cursorTime)/maxX*pw;
    c.strokeStyle='#3f5147';c.lineWidth=1;c.setLineDash([2,3]);c.beginPath();c.moveTo(cx,top);c.lineTo(cx,top+ph);c.stroke();c.setLineDash([]);
    if(!surface)$('process-key').innerHTML=list.map((r,i)=>'<span style="--key-color:'+colors[i]+'">组'+(i+1)+' · '+esc(r.label)+'</span>').join('');
  }
  function renderReadings(list){
    const max=Math.max(0,...list.map(r=>result(r).series.at(-1).time));
    cursorTime=Math.max(0,Math.min(max,cursorTime));
    $('read-time').max=$('read-minute').max=max;$('read-time').value=$('read-minute').value=cursorTime.toFixed(2);
    $('read-time').disabled=$('read-minute').disabled=!list.length;
    $('cursor-label').textContent=list.length?'读取实验开始后 '+fmt(cursorTime,2)+' min':'选择1至9组记录以读取数据';
    $('readout-table').innerHTML=list.length?'<div class="table-scroll"><table><thead><tr><th>组别</th><th>采样时刻 min</th><th>出流 mm/h</th><th>径流 mm</th><th>泥沙 g/m²</th><th>阶段</th></tr></thead><tbody>'+list.map((r,i)=>{
      const sample=W.readAt(result(r),cursorTime);
      if(!sample)return '<tr><td>组'+(i+1)+'</td><td colspan="5">已超出本组计算终点，不外推读数</td></tr>';
      return '<tr><td>组'+(i+1)+'</td><td>'+fmt(sample.time,3)+'</td><td>'+fmt(sample.discharge,4)+'</td><td>'+fmt(sample.runoff,4)+'</td><td>'+fmt(sample.sediment,4)+'</td><td>'+(sample.time<r.params.duration?'降雨':'退水')+'</td></tr>';
    }).join('')+'</tbody></table></div>':'';
  }
  function setCursor(value){
    if(!Number.isFinite(value))return;cursorTime=value;const list=comparisonRecords();renderReadings(list);drawProcess(list);
  }
  function pointerRead(e){
    if(e.type==='pointermove'&&e.pointerType!=='mouse')return;
    const list=comparisonRecords();if(!list.length)return;
    const rect=$('process-chart').getBoundingClientRect(),max=Math.max(...list.map(r=>result(r).series.at(-1).time));
    setCursor(Math.max(0,Math.min(1,(e.clientX-rect.left-52)/(rect.width-76)))*max);
  }
  function exportChart(){
    const list=comparisonRecords();if(!list.length)return;
    const canvas=document.createElement('canvas'),w=1600,chartH=440;
    canvas.width=w;canvas.height=chartH+160+list.length*60;
    const c=canvas.getContext('2d');c.fillStyle='#fcfcf5';c.fillRect(0,0,w,canvas.height);
    c.fillStyle='#304c3b';c.font='bold 24px "Microsoft YaHei",sans-serif';c.fillText('水土流失教学模拟 · 过程对照（仅考虑坡面水蚀）',35,42);
    c.font='15px "Microsoft YaHei",sans-serif';c.fillText('读数线：'+fmt(cursorTime,2)+' min · △ 开始产流 · 虚线 停雨 · ● 计算终点',35,70);
    c.save();c.translate(0,88);drawProcess(list,{c,w,h:chartH});c.restore();
    list.forEach((r,i)=>{
      const y=chartH+120+i*60,p=r.params,a=result(r),sample=W.readAt(a,cursorTime);
      c.fillStyle=colors[i];c.fillRect(35,y-12,12,12);c.fillStyle='#304c3b';c.font='16px "Microsoft YaHei",sans-serif';
      c.fillText('组'+(i+1)+' · '+r.label+' · '+(r.group||'未分组')+' · '+M.SOILS[p.soil].label+' '+p.slope+'° / '+p.rain+' mm/h / '+p.duration+' min / 覆盖'+p.cover+'% / '+disturbanceName(p)+' / '+practiceName(p),58,y,w-95);
      c.fillStyle='#62725a';c.font='13px "Microsoft YaHei",sans-serif';
      const text=sample?'采样 '+fmt(sample.time,3)+' min：出流 '+fmt(sample.discharge,4)+' mm/h；径流 '+fmt(sample.runoff,4)+' mm；泥沙 '+fmt(sample.sediment,4)+' g/m²':'请求时刻超过本组计算终点，不外推读数';
      c.fillText(text+' · 模型 '+r.version,58,y+23,w-95);
    });
    c.fillStyle='#6d725f';c.font='13px "Microsoft YaHei",sans-serif';
    c.fillText('未校准教学模型；读数取最近保存采样点。保留剩余水沙，不将截止累计输出视为无限时间的最终总量。',35,canvas.height-17);
    canvas.toBlob(blob=>{if(blob)download('水土流失_过程对照.png',blob,'image/png');else toast('图片生成失败，请重试。');},'image/png');
  }
  function portableTemplate(){
    if(window.SoilPortableTemplate)return window.SoilPortableTemplate;
    const embedded=$('portable-template');if(embedded)return JSON.parse(embedded.textContent);
    throw new Error('分享模板未加载，请确认项目文件完整');
  }
  function openShare(){
    const list=selectedRecords();if(!list.length)return;
    $('share-summary').textContent='将包含所选 '+list.length+' 条实验的条件、完整结果和课题分组；不包含其他记录或回收站。';
    $('share-list').textContent=list.map(r=>r.label).join('、');
    $('share-dialog').showModal();
  }
  $('read-time').addEventListener('input',e=>setCursor(+e.target.value));
  $('read-minute').addEventListener('input',e=>{if(e.target.value!=='')setCursor(+e.target.value);});
  $('process-chart').addEventListener('pointermove',pointerRead);
  $('process-chart').addEventListener('pointerdown',pointerRead);
  $('export-chart').addEventListener('click',exportChart);
  $('export-html').addEventListener('click',openShare);
  $('close-share').addEventListener('click',()=>$('share-dialog').close());
  $('download-share').addEventListener('click',()=>{
    try{
      const html=W.portable(portableTemplate(),selectedRecords(),$('include-notes').checked);
      download('水土流失_分享实验_v0.7.1.html',html,'text/html;charset=utf-8');if(sharedMode&&selectedRecords().length===activeRecords().length)pendingSave=false;$('share-dialog').close();
      toast('已生成带数据的分享文件，直接发送这个 HTML 即可。');
    }catch(err){toast(err.message);}
  });
  function renderDifferences(list){
    const base=list.find(r=>r.id===$('compare-baseline').value)||list[0],key=$('compare-measure').value;
    if(!base){$('difference-table').innerHTML='';$('process-key').innerHTML='';return;}
    const unit=key==='sediment'?'g/m²':'mm',b=result(base).totals[key];
    $('difference-table').innerHTML='<div class="table-scroll"><table><thead><tr><th>组别</th><th>与基准差值 '+unit+'</th><th>相对变化</th><th>开始产流 min</th><th>峰值出流 mm/h</th></tr></thead><tbody>'+list.map((r,i)=>{
      const t=result(r).totals,d=R.delta(t[key],b);
      return '<tr><td>组'+(i+1)+(r.id===base.id?'（基准）':'')+'</td><td>'+(d.absolute>0?'+':'')+fmt(d.absolute)+'</td><td>'+(d.relative===null?'基准为零，不计算百分比':(d.relative>0?'+':'')+fmt(d.relative,1)+'%')+'</td><td>'+(t.runoffStart===null?'未产流':fmt(t.runoffStart,2))+'</td><td>'+fmt(t.peakDischarge)+'</td></tr>';
    }).join('')+'</tbody></table></div>';
  }
  function tick(time){
    const dt=lastFrame?Math.min(time-lastFrame,100):0;lastFrame=time;
    if(current&&playing&&page==='lab'){
      playbackFloat+=dt/1000*(current.series.length-1)/18*+$('speed').value;
      if(playbackFloat>=current.series.length-1){playbackFloat=current.series.length-1;playing=false;}
      const next=Math.floor(playbackFloat);if(next!==currentIndex||!playing)updatePlayback();
    }
    if(page==='lab'&&playing)drawLandscape(time);
    requestAnimationFrame(tick);
  }
  $('parameters').addEventListener('input',()=>{clearCurrent();});
  $('parameters').addEventListener('submit',e=>{e.preventDefault();if(records.length>=MAX_RECORDS){toast('最多60条（含回收站），请先备份并清理回收站。');return;}
    try{const r=addRecord(params());selected=new Set([r.id]);persist();attachResult(r,true);renderRecords();toast('计算完成；保存状态见页面底部。');}catch(err){toast(err.message);}
  });
  $('reset').addEventListener('click',()=>{setParams(M.DEFAULTS);clearCurrent();});
  document.querySelectorAll('[data-example]').forEach(button=>button.addEventListener('click',()=>openExample(button)));
  $('leave-example').addEventListener('click',leaveExample);
  document.querySelectorAll('[data-page]').forEach(el=>el.addEventListener('click',()=>showPage(el.dataset.page)));
  document.querySelectorAll('[data-go]').forEach(el=>el.addEventListener('click',()=>showPage(el.dataset.go)));
  document.querySelector('.brand').addEventListener('click',e=>{e.preventDefault();showPage('lab');});
  $('play-pause').addEventListener('click',()=>{if(!current)return;if(currentIndex===current.series.length-1)playbackFloat=0;playing=!playing;updatePlayback();});
  $('timeline').addEventListener('input',()=>{playing=false;playbackFloat=+$('timeline').value;updatePlayback();});
  $('explain-result').addEventListener('click',()=>{if(!current)return;playing=false;playbackFloat=current.series.length-1;updatePlayback();$('tutor-insight').innerHTML=guidanceHTML(T.analyze([current]));});
  $('question-form').addEventListener('submit',e=>{
    e.preventDefault();const plan=T.plan($('question').value);
    $('plan-response').innerHTML='<b>'+esc(plan.title)+'</b><p>'+esc(plan.message)+'</p>'+
      (plan.matched?'<p>保持不变：'+plan.controls.map(esc).join('；')+'</p><button class="button primary" id="run-plan">运行这 '+plan.runs.length+' 组实验 →</button>':'');
    if(plan.matched)$('run-plan').addEventListener('click',()=>runBatch(plan));
  });
  $('task-cards').innerHTML=T.TASKS.map((task,i)=>'<article class="task-card"><span class="task-number">EXPERIMENT / 0'+(i+1)+'</span><span class="task-count">'+task.runs.length+' 组对照</span><h3>'+esc(task.title)+'</h3><p>'+esc(task.description)+'</p><button class="button secondary" data-task="'+task.id+'">运行这组实验 ↗</button></article>').join('');
  $('task-cards').addEventListener('click',e=>{const b=e.target.closest('[data-task]');if(b)runBatch(T.TASKS.find(t=>t.id===b.dataset.task));});
  $('records-body').addEventListener('change',e=>{const id=e.target.dataset.select;if(!id)return;if(e.target.checked)selected.add(id);else selected.delete(id);renderRecords();});
  $('records-body').addEventListener('click',e=>{
    const detail=e.target.closest('[data-detail]'),del=e.target.closest('[data-delete]'),restore=e.target.closest('[data-restore]'),purge=e.target.closest('[data-purge]');
    if(detail)openDetail(records.find(r=>r.id===detail.dataset.detail));
    if(del)discard([del.dataset.delete]);
    if(restore)restoreRecords([restore.dataset.restore]);
    if(purge&&confirm('永久删除这条回收站记录？此操作无法撤销，请先导出完整 JSON 备份。')){
      records=records.filter(r=>r.id!==purge.dataset.purge);persist();renderRecords();toast('已永久删除。');
    }
  });
  $('select-recent').addEventListener('click',()=>{resetFilters();selected=new Set(activeRecords().slice(0,9).map(r=>r.id));renderRecords();});
  $('select-visible').addEventListener('click',()=>{selected=new Set(visibleRecords().filter(r=>!r.deletedAt).map(r=>r.id));renderRecords();});
  $('bulk-trash').addEventListener('click',()=>discard(selectedRecords().map(r=>r.id)));
  $('undo-delete').addEventListener('click',()=>restoreRecords(undoIds.slice()));
  $('apply-group').addEventListener('click',()=>{
    const group=W.clean($('move-group').value);for(const r of selectedRecords())r.group=group;
    resetFilters();persist();renderRecords();toast('所选记录已更新课题分组。');
  });
  function changeFilter(){
    filters={query:$('record-search').value,group:$('filter-group').value==='all'?null:$('filter-group').value.slice(6),batch:$('filter-batch').value,trash:$('record-view').value==='trash'};
    selected.clear();renderRecords();
  }
  $('record-search').addEventListener('input',changeFilter);
  for(const id of ['filter-group','filter-batch','record-view'])$(id).addEventListener('change',changeFilter);
  $('clear-selection').addEventListener('click',()=>{selected.clear();renderRecords();});
  $('compare-measure').addEventListener('change',renderComparison);
  $('close-dialog').addEventListener('click',()=>$('record-dialog').close());
  $('record-dialog').addEventListener('click',e=>{if(e.target===$('record-dialog')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close();}});
  $('replay-record').addEventListener('click',()=>{$('record-dialog').close();showPage('lab');attachResult(detailRecord,true);});
  $('download-series').addEventListener('click',exportSeries);
  $('export-all').addEventListener('click',exportAll);
  $('export-report').addEventListener('click',exportReport);
  $('export-json').addEventListener('click',()=>exportBackup(records,'水土流失_完整备份.json'));
  $('export-selected').addEventListener('click',()=>exportBackup(selectedRecords(),'水土流失_所选实验.json'));
  $('save-notes').addEventListener('click',saveNotes);
  for(const id of ['research-question','prediction','project-name'])$(id).addEventListener('input',()=>{
    draft={question:$('research-question').value,prediction:$('prediction').value,group:W.clean($('project-name').value)};
    pendingSave=true;clearTimeout(draftTimer);draftTimer=setTimeout(persist,350);
  });
  for(const k of ['observation','evidence','explanation','nextStep'])$('note-'+k).addEventListener('input',()=>{
    if(!currentRecord)return;currentRecord.notes[k]=$('note-'+k).value.slice(0,3000);
    pendingSave=true;clearTimeout(draftTimer);draftTimer=setTimeout(persist,350);
  });
  $('rename-record').addEventListener('click',()=>{
    if(!detailRecord)return;detailRecord.label=$('record-label').value.trim().slice(0,60)||'实验记录';
    detailRecord.group=W.clean($('record-project').value);$('record-dialog-title').textContent=detailRecord.label;persist();renderRecords();renderNotebook();toast('名称已更新。');
  });
  $('recompute-record').addEventListener('click',()=>{
    if(!detailRecord)return;
    if(records.length>=MAX_RECORDS){toast('最多60条（含回收站），请先备份并清理回收站。');return;}
    const source=detailRecord,r=addRecord(source.params,source.label+'（重算）',{question:source.notes.question,prediction:source.notes.prediction},source.id);
    r.group=source.group;selected=new Set([source.id,r.id]);persist();renderRecords();$('record-dialog').close();attachResult(r,false);showPage('compare');toast('已另存一条重算结果，原记录保持不变。');
  });
  $('process-measure').addEventListener('change',()=>drawProcess(comparisonRecords()));
  $('compare-baseline').addEventListener('change',()=>renderDifferences(comparisonRecords()));
  $('import-json').addEventListener('change',async e=>{
    const file=e.target.files[0];if(!file)return;
    try{
      if(file.size>40*1024*1024)throw new Error('文件超过40MB上限');
      const data=JSON.parse(await file.text()),decoded=R.decode(data);
      if(exampleSession)throw new Error('返回自己的实验后再导入备份');
      if(!decoded.records.length)throw new Error('文件中没有记录');
      const merged=R.merge(records,decoded.records);
      records=merged.records;resetFilters();selected=new Set((merged.fresh.length?merged.fresh:decoded.records).filter(r=>!r.deletedAt).slice(0,9).map(r=>r.id));
      persist();renderRecords();
      toast('新增 '+merged.fresh.length+' 条；跳过 '+merged.duplicates+' 条相同记录。'+(merged.conflicts?'同ID不同内容已另存副本。':'')+(decoded.migrated?'旧格式已标记为参数恢复。':'原始快照未重算。'));
    }catch(err){toast('未导入：'+err.message);}finally{e.target.value='';}
  });
  window.addEventListener('resize',()=>{drawCharts();if(page==='lab')drawLandscape(0);if(page==='compare'){drawComparison(comparisonRecords());drawProcess(comparisonRecords());}});
  window.addEventListener('beforeunload',e=>{if(pendingSave){e.preventDefault();e.returnValue='';}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){playing=false;if(current)updatePlayback();}});
  document.querySelector('main').inert=true;
  restore().finally(()=>{
    document.querySelector('main').inert=false;updateLabels();renderNotebook();renderRecords();drawCharts();drawLandscape(0);requestAnimationFrame(tick);
    if(sharedMode&&records.length){attachResult(selectedRecords()[0]||records[0],false);showPage('compare');}
    ready=true;
  });
})();
