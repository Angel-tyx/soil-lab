/* Browser-only UI. Computation and guidance live in separate, testable modules. */
(() => {
  'use strict';
  const M = window.SoilModel, T = window.SoilTutor;
  const $ = id => document.getElementById(id);
  const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt = (v, digits = 2) => Number(v).toLocaleString('zh-CN', {minimumFractionDigits: digits, maximumFractionDigits: digits});
  const colors = ['#56866a','#bd8653','#7196ab','#9a9d60','#ae7665','#6e8f8b','#ac985f','#7b8b55','#968793'];
  const KEY = 'geo-soil-lab-v2', MAX_RECORDS = 60;
  let records = [], selected = new Set(), current = null, currentIndex = 0, playing = false;
  let page = 'lab', lastFrame = 0, playbackFloat = 0, toastTimer, detailRecord = null, serial = 0;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function toast(text) { $('toast').textContent = text; $('toast').classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('visible'), 4000); }
  if (!M || !T) { toast('模型文件未能加载，请确认项目文件完整后重新打开。'); return; }
  function params() {
    return {soil: document.querySelector('input[name="soil"]:checked').value,
      slope: +$('slope').value, rain: +$('rain').value, duration: +$('duration').value, cover: +$('cover').value};
  }
  function setParams(p) { document.querySelector('input[name="soil"][value="' + p.soil + '"]').checked = true; ['slope','rain','duration','cover'].forEach(k => $(k).value = p[k]); updateLabels(); }
  function updateLabels() {
    const p = params(), units = {slope:'°',rain:'mm/h',duration:'min',cover:'%'};
    Object.keys(units).forEach(k => $(k+'-value').innerHTML = esc(p[k]) + ' <small>' + units[k] + '</small>');
    $('rain-total').innerHTML = fmt(p.rain*p.duration/60,1) + ' <small>mm</small>';
    $('soil-note').textContent = M.SOILS[p.soil].description;
    if (!current) $('scene-soil').textContent = M.SOILS[p.soil].label + '预设';
  }
  function clearCurrent() {
    current = null; currentIndex = playbackFloat = 0; playing = false;
    $('play-pause').disabled = true; $('timeline').disabled = true; $('timeline').value = 0;
    $('explain-result').disabled = true; $('run-status').textContent = '条件已更新'; $('run-status').classList.remove('running');
    $('pending-note').textContent = '新条件尚未运行，已有结果保留在对照分析中。';
    ['runoff','sediment','infiltration'].forEach(k => $('metric-'+k).textContent = '—');
    $('elapsed').textContent = '0.0 min'; $('end-time').textContent = '—'; $('chart-label').textContent = '运行后生成 · 跟随回放进度';
    $('tutor-insight').innerHTML = '<p>条件已更新。先作出新的预测，再运行实验。</p>';
    updateLabels(); drawCharts(); drawLandscape(0);
  }
  function result(record) { if (!record.result) record.result = M.simulate(record.params); return record.result; }
  function safeRecord(item) {
    if (!item || typeof item !== 'object' || !item.params || typeof item.params !== 'object' || Array.isArray(item.params) || !Object.keys(M.DEFAULTS).every(k => Object.prototype.hasOwnProperty.call(item.params,k))) throw new Error('记录必须包含完整的土壤、坡度、雨强、历时和覆盖条件');
    const checked = M.simulate(item.params);
    const steps={slope:1,rain:5,duration:5,cover:5};
    if(Object.keys(steps).some(k=>Math.abs(checked.params[k]/steps[k]-Math.round(checked.params[k]/steps[k]))>1e-9)) throw new Error('记录参数不符合当前界面步长：坡度1°，雨强5 mm/h，历时5 min，覆盖率5%');
    return {id: 'r'+Date.now().toString(36)+'-'+(++serial), label: String(item.label || '导入实验').slice(0,60),
      created: typeof item.created === 'string' && Number.isFinite(Date.parse(item.created)) ? item.created : new Date().toISOString(),
      params: checked.params, version:M.VERSION, result:checked};
  }
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify({schema:2,version:M.VERSION,records:records.map(({id,label,created,params,version})=>({id,label,created,params,version}))})); }
    catch (_) { toast('浏览器未能保存记录，请导出JSON备份；当前页面仍可使用。'); }
  }
  function restore() {
    try {
      const raw = localStorage.getItem(KEY); if (!raw) return;
      const data = JSON.parse(raw);
      if (data.schema !== 2 || !Array.isArray(data.records) || data.records.length > MAX_RECORDS) throw new Error();
      records = data.records.map(safeRecord);
      if (data.version !== M.VERSION) toast('已按当前模型重新计算旧记录；请保留原始导出文件供比较。');
    } catch (_) { toast('本地记录无法读取，原数据未覆盖。你可以导入JSON备份恢复。'); }
  }
  function addRecord(p, label) {
    const r = safeRecord({params:p,label:label || '自由实验 '+(records.length+1)});
    records.unshift(r); return r;
  }
  function attachResult(r, autoplay) {
    current = result(r); currentIndex = playbackFloat = 0; playing = !!autoplay && !reduced;
    setParams(current.params);
    $('timeline').max = current.series.length-1; $('timeline').value=0; $('timeline').disabled=false;
    $('play-pause').disabled=false; $('explain-result').disabled=false;
    $('end-time').textContent = fmt(current.series.at(-1).time,0)+' min';
    $('scene-soil').textContent = M.SOILS[current.params.soil].label+' · '+current.params.slope+'°';
    $('pending-note').textContent='结果已保存。可回放过程，或到对照分析中比较。';
    $('tutor-insight').innerHTML='<p>本场降雨持续 '+current.params.duration+' 分钟，随后继续计算15分钟退水。</p><p>观察曲线何时开始上升，再尝试解释变化。</p>';
    if (!playing) currentIndex=playbackFloat=current.series.length-1;
    updatePlayback();
  }
  function updatePlayback() {
    if(!current) return;
    currentIndex = Math.max(0,Math.min(current.series.length-1,Math.floor(playbackFloat)));
    const s = current.series[currentIndex];
    $('timeline').value = currentIndex; $('elapsed').textContent=fmt(s.time,1)+' min';
    ['runoff','sediment','infiltration'].forEach(k => $('metric-'+k).textContent=fmt(s[k]));
    $('play-pause').textContent = playing ? 'Ⅱ' : '▶';
    $('play-pause').setAttribute('aria-label',playing?'暂停过程回放':'播放过程回放');
    const end = currentIndex===current.series.length-1;
    $('run-status').textContent = end ? '回放完成' : (s.time<current.params.duration?'降雨阶段':'退水阶段')+(playing?' · 回放中':' · 已暂停');
    $('run-status').classList.toggle('running',playing);
    $('chart-label').textContent='截至 '+fmt(s.time,1)+' min · '+(end?'含15 min退水':'过程回放');
    drawCharts(); drawLandscape(0);
  }
  function runBatch(task) {
    if(records.length+task.runs.length>MAX_RECORDS) {toast('最多保存60条记录，请先导出备份并删除不需要的记录。');return;}
    try {
      const fresh = task.runs.map((p,i) => addRecord(p, task.title+' '+(i+1)));
      selected = new Set(fresh.map(r=>r.id)); persist(); attachResult(fresh[0],false); renderRecords(); showPage('compare');
      toast('已完成 '+task.runs.length+' 组实验，勾选记录可继续比较。');
    } catch(e) {toast('运行失败：'+e.message);}
  }
  function showPage(name) {
    if(!['lab','compare','guide'].includes(name)) return;
    page=name; document.querySelectorAll('.page').forEach(el=>el.classList.toggle('active',el.id==='page-'+name));
    document.querySelectorAll('[data-page]').forEach(el=>el.classList.toggle('active',el.dataset.page===name));
    if(name!=='lab') playing=false;
    window.scrollTo({top:0,behavior:'instant'});
    requestAnimationFrame(()=>{if(name==='compare') renderComparison(); if(name==='lab'){drawLandscape(0);updatePlayback();drawCharts();}});
  }
  function selectedRecords() {return records.filter(r=>selected.has(r.id)).reverse();}
  function renderRecords() {
    $('record-count').textContent=records.length; $('empty-records').hidden=!!records.length;
    $('records-body').innerHTML=records.map(r=>{
      const p=r.params, totals=result(r).totals;
      return '<tr class="'+(selected.has(r.id)?'selected':'')+'"><td><input type="checkbox" data-select="'+esc(r.id)+'" '+(selected.has(r.id)?'checked':'')+' aria-label="选择'+esc(r.label)+'"></td><td><strong>'+esc(r.label)+'</strong><small>'+esc(new Date(r.created).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}))+'</small></td><td>'+M.SOILS[p.soil].label+'</td><td>'+p.slope+'</td><td>'+p.rain+'</td><td>'+p.duration+'</td><td>'+p.cover+'</td><td>'+fmt(totals.runoff)+'</td><td>'+fmt(totals.sediment)+'</td><td><button class="table-button" data-detail="'+esc(r.id)+'">详情</button><button class="table-button delete" data-delete="'+esc(r.id)+'" aria-label="删除'+esc(r.label)+'">移除</button></td></tr>';
    }).join('');
    renderComparison();
  }
  function guidanceHTML(analysis) {
    return '<p>'+esc(analysis.summary)+'</p>'+analysis.warnings.map(s=>'<p class="warning">'+esc(s)+'</p>').join('')+
      (analysis.observations.length?'<ul>'+analysis.observations.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>':'')+
      (analysis.questions.length?'<p><b>继续追问</b></p><ul>'+analysis.questions.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>':'');
  }
  function renderComparison() {
    const list = selectedRecords(); $('selection-label').textContent='已选择 '+list.length+' / 9 组 · 共 '+records.length+' 条记录';
    $('export-all').disabled=!records.length; $('export-json').disabled=!records.length; $('export-report').disabled=!list.length;
    $('comparison-insight').innerHTML=list.length?guidanceHTML(T.analyze(list.map(result))):'<p class="muted">选择至少两组记录，检查条件，再比较结果。</p>';
    if(list.some(r=>result(r).metadata.recessionTruncated)) $('comparison-insight').innerHTML+='<p class="warning">部分实验在15分钟退水后仍有地表水或悬移泥沙。这里比较的是截至计算结束的累计输出，并非无限时间后的最终输出；剩余量见记录详情。</p>';
    if(page==='compare') drawComparison(list);
  }
  function openDetail(r) {
    detailRecord=r; const a=result(r),t=a.totals,p=a.params;
    $('record-dialog-title').textContent=r.label;
    const rows=[['土壤预设',M.SOILS[p.soil].label],['坡度 / 雨强 / 历时 / 覆盖',p.slope+'° / '+p.rain+' mm/h / '+p.duration+' min / '+p.cover+'%'],['统计截至',fmt(a.series.at(-1).time,1)+' min（降雨后15 min）'],['降雨 / 入渗',fmt(t.rainfall)+' / '+fmt(t.infiltration)+' mm'],['坡底累计径流',fmt(t.runoff)+' mm（'+fmt(t.runoff*100,1)+' L）'],['坡底输出泥沙',fmt(t.sediment)+' g/m²（'+fmt(t.sediment*100,1)+' g）'],['坡面剥离 / 坡内沉积',fmt(t.detachment)+' / '+fmt(t.deposition)+' g/m²'],['剩余地表水 / 悬移存量',fmt(t.surfaceWater,4)+' mm / '+fmt(t.suspended,4)+' g/m²']];
    $('record-detail').innerHTML='<div class="table-scroll"><table><tbody>'+rows.map(x=>'<tr><td>'+esc(x[0])+'</td><td>'+esc(x[1])+'</td></tr>').join('')+'</tbody></table></div><div class="balance">水量收支残差 '+a.balance.water.toExponential(2)+' mm<br>泥沙收支残差 '+a.balance.sediment.toExponential(2)+' g/m²</div><p>模型版本：'+esc(M.VERSION)+'。结果为教学模拟，参数未经实测校准。'+(a.metadata.recessionTruncated?'本组在计算结束时仍有剩余水沙，不能把累计输出当作无限时间后的最终总量。':'')+'</p>';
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
    const head=['记录','模型版本','创建时间','土壤','坡度_deg','雨强_mm_h','历时_min','覆盖_pct','截至_min','降雨_mm','入渗_mm','径流_mm','输出泥沙_g_m2','剥离_g_m2','沉积_g_m2','剩余水_mm','悬移存量_g_m2','水收支残差_mm','泥沙收支残差_g_m2'];
    const rows=records.slice().reverse().map(r=>{const a=result(r),p=a.params,t=a.totals;return[r.label,M.VERSION,r.created,M.SOILS[p.soil].label,p.slope,p.rain,p.duration,p.cover,a.series.at(-1).time,t.rainfall,t.infiltration,t.runoff,t.sediment,t.detachment,t.deposition,t.surfaceWater,t.suspended,a.balance.water,a.balance.sediment];});
    download('水土流失_实验汇总.csv',csv([head,...rows]),'text/csv;charset=utf-8');
  }
  function exportSeries() {
    if(!detailRecord)return;const a=result(detailRecord),keys=['time','rainfall','infiltration','runoff','discharge','sediment','detachment','deposition','surfaceWater','suspended'];
    const header=['时间_min','降雨_mm','入渗_mm','径流_mm','出流强度_mm_h','输出泥沙_g_m2','剥离_g_m2','沉积_g_m2','剩余水_mm','悬移存量_g_m2'];
    const p=a.params,meta=[detailRecord.label,M.VERSION,detailRecord.created,M.SOILS[p.soil].label,p.slope,p.rain,p.duration,p.cover];
    const metaHead=['记录','模型版本','创建时间','土壤','坡度_deg','雨强_mm_h','历时_min','覆盖_pct'];
    download('水土流失_时间序列.csv',csv([[...metaHead,...header],...a.series.map(s=>[...meta,...keys.map(k=>s[k])])]),'text/csv;charset=utf-8');
  }
  function exportReport(){
    const list=selectedRecords();if(!list.length)return;const analysis=T.analyze(list.map(result));
    const lines=['# 水土流失虚拟实验记录','','模型版本：'+M.VERSION,'说明：以下均为未校准教学模型的计算结果。','','## 研究问题与预测','','研究问题：____','实验前预测与理由：____','','## 实验条件与结果','','|组别|土壤|坡度°|雨强mm/h|历时min|覆盖%|径流mm|输出泥沙g/m²|剩余水mm|悬移g/m²|截至min|','|---|---|---|---|---|---|---|---|---|---|---|'];
    list.forEach((r,i)=>{const a=result(r),p=a.params,t=a.totals;lines.push('|'+[i+1,M.SOILS[p.soil].label,p.slope,p.rain,p.duration,p.cover,fmt(t.runoff),fmt(t.sediment),fmt(t.surfaceWater,4),fmt(t.suspended,4),fmt(a.series.at(-1).time,1)].join('|')+'|');});
    lines.push('','固定条件：水平投影面积100m²，均匀坡面，初始无地表水。每组降雨后追加15min退水，仍可能留有水沙。','','## 规则指导（不是大模型回答）','',analysis.summary,'',...analysis.observations.map(x=>'- '+x),'',...analysis.warnings.map(x=>'- 注意：'+x),'','## 我的解释与下一步实验','','我观察到：____','支持判断的数据：____','可能机制及仍需验证之处：____','下一轮实验只改变：____','','## 模型边界','','本模型使用教学假设参数，未对实际地区校准；不包含沟道侵蚀、长期土壤变化或流域汇流。模型内的趋势不能代替真实观测证据。','','## 继续追问','',...analysis.questions.map(x=>'- '+x));
    download('水土流失_实验报告.md',lines.join('\n'),'text/markdown;charset=utf-8');
  }
  function canvasInfo(id){
    const canvas=$(id),rect=canvas.getBoundingClientRect();if(rect.width<1||rect.height<1)return null;
    const dpr=Math.min(window.devicePixelRatio||1,2),w=rect.width,h=rect.height;
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
    const c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);return {c,w,h};
  }
  function path(c,points,fill,stroke){c.beginPath();points.forEach((p,i)=>i?c.lineTo(...p):c.moveTo(...p));c.closePath();if(fill){c.fillStyle=fill;c.fill();}if(stroke){c.strokeStyle=stroke;c.stroke();}}
  function drawLandscape(clock) {
    const inf=canvasInfo('landscape');if(!inf)return;const {c,w,h}=inf,p=current?current.params:params(),s=current?current.series[currentIndex]:null;
    const gradient=c.createLinearGradient(0,0,0,h);gradient.addColorStop(0,'#e9f0e5');gradient.addColorStop(1,'#f4f4e6');c.fillStyle=gradient;c.fillRect(0,0,w,h);
    c.fillStyle='#e2e9d7';c.beginPath();c.ellipse(w*.5,h*.79,w*.39,h*.055,-.06,0,Math.PI*2);c.fill();
    const x1=w*.12,x2=w*.72,frontY=h*.53-p.slope/35*h*.19,endY=h*.66,dx=w*.10,dy=-h*.14,depth=h*.16;
    const A=[x1,frontY],B=[x2,endY],D=[x1+dx,frontY+dy],C=[x2+dx,endY+dy];
    const soilColors={sand:['#c9ab77','#dcc394','#b89a68'],loam:['#ad885c','#c09f73','#97724d'],clay:['#b87d60','#cb9b7c','#99674f']},sc=soilColors[p.soil];
    path(c,[A,B,[B[0],B[1]+depth],[A[0],A[1]+depth]],sc[0]);
    path(c,[B,C,[C[0],C[1]+depth],[B[0],B[1]+depth]],sc[2]);
    path(c,[A,B,C,D],sc[1]);
    for(let i=0;i<80;i++){const u=((i*73)%101)/101,v=((i*37)%103)/103,x=x1+(x2-x1)*u,y=frontY+(endY-frontY)*u+v*depth;c.fillStyle=i%3===0?'#75583e55':'#f0d9ad66';c.beginPath();c.arc(x,y,1+(i%2),0,7);c.fill();}
    const turf='#7a9b55'; c.strokeStyle='#d6c29a66';c.lineWidth=.7;
    for(let row=1;row<4;row++){const v=row/4;c.beginPath();c.moveTo(x1+dx*v,frontY+dy*v);c.lineTo(x2+dx*v,endY+dy*v);c.stroke();}
    for(let i=0;i<70;i++){const u=((i*37+5)%100)/100,v=((i*29+11)%100)/100;
      if(((i*43)%100)>=p.cover)continue;
      const x=x1+(x2-x1)*u+dx*v,y=frontY+(endY-frontY)*u+dy*v,gh=7+(i%5)*1.6;
      c.strokeStyle=turf;c.lineWidth=1.6;c.beginPath();c.moveTo(x-4,y-2);c.quadraticCurveTo(x-1,y-gh,x,y);c.quadraticCurveTo(x+1,y-gh-2,x+4,y-gh*.6);c.moveTo(x,y);c.lineTo(x-2,y-gh);c.stroke();
    }
    if(s&&s.surfaceWater>.001){path(c,[A,B,C,D],'rgba(94,156,175,'+Math.min(.4,.08+s.surfaceWater*.02)+')');}
    const activeRain=s&&s.time<p.duration&&p.rain>0;
    if(activeRain){c.strokeStyle='#80aabd99';c.lineWidth=1.1;for(let i=0;i<Math.round(p.rain*.48);i++){const x=w*.12+(((i*97)%503)/503)*w*.7,y=((i*41+(playing?clock*.11:0))%(h*.48))+h*.08;c.beginPath();c.moveTo(x,y);c.lineTo(x-3,y+8);c.stroke();}}
    if(s&&s.infiltration>0){c.strokeStyle='#648b96aa';c.lineWidth=1.2;for(let i=0;i<4;i++){const u=.15+i*.2,x=x1+(x2-x1)*u+dx*.5,y=frontY+(endY-frontY)*u+dy*.5+6;c.beginPath();c.moveTo(x,y);c.lineTo(x,y+15);c.lineTo(x-3,y+11);c.moveTo(x,y+15);c.lineTo(x+3,y+11);c.stroke();}c.fillStyle='#5c7780';c.font='10px "Microsoft YaHei"';c.fillText('入渗',x1+14,frontY+depth+17);}
    if(s&&s.discharge>.001){for(let i=0;i<8;i++){const u=(((i*.123)+(playing?clock*.00012:0))%1),v=.35+(i%3)*.18;
      const x=x1+(x2-x1)*u+dx*v,y=frontY+(endY-frontY)*u+dy*v;
      c.strokeStyle='#5a9caf';c.lineWidth=1.8;c.beginPath();c.moveTo(x,y);c.lineTo(x+9,y+(endY-frontY)*9/(x2-x1));c.stroke();
      c.fillStyle='#9a7549';c.beginPath();c.arc(x+4,y+1,1.3,0,7);c.fill();}}
    const bucketX=w*.84,bucketY=h*.66,bucketW=w*.09,bucketH=h*.16;
    c.strokeStyle='#9bada0';c.lineWidth=1.3;c.fillStyle='#f7f8ef';c.beginPath();c.moveTo(bucketX,bucketY);c.lineTo(bucketX+bucketW,bucketY);c.lineTo(bucketX+bucketW*.84,bucketY+bucketH);c.lineTo(bucketX+bucketW*.16,bucketY+bucketH);c.closePath();c.fill();c.stroke();
    if(s&&s.runoff>.001){const fill=Math.min(.85,s.runoff/Math.max(1,p.rain*p.duration/60)*.9);const top=bucketY+bucketH*(1-fill);
      path(c,[[bucketX+bucketW*.15,top],[bucketX+bucketW*.85,top],[bucketX+bucketW*.82,bucketY+bucketH-2],[bucketX+bucketW*.18,bucketY+bucketH-2]],'#83afb49e');
      if(s.sediment>0)c.fillStyle='#b18c63',c.fillRect(bucketX+bucketW*.2,bucketY+bucketH-5,bucketW*.6,3);}
    if(s&&s.discharge>.001){c.strokeStyle='#80aabd';c.beginPath();c.moveTo(C[0],C[1]);c.quadraticCurveTo(bucketX+6,C[1]+8,bucketX+bucketW*.4,bucketY+12);c.stroke();}
    c.font='9px "Microsoft YaHei"';c.fillStyle='#829077';c.textAlign='center';c.fillText('坡底收集',bucketX+bucketW*.5,bucketY+bucketH+16);c.textAlign='left';
    c.setLineDash([3,4]);c.strokeStyle='#a9b29c';c.lineWidth=1;c.beginPath();c.moveTo(x1,frontY+depth+2);c.lineTo(x1+w*.13,frontY+depth+2);c.stroke();c.setLineDash([]);
    c.fillStyle='#718567';c.fillText(p.slope+'°',x1+w*.06,frontY+depth+14);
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
  $('parameters').addEventListener('submit',e=>{e.preventDefault();if(records.length>=MAX_RECORDS){toast('最多保存60条记录，请先导出并移除不需要的记录。');return;}
    try{const r=addRecord(params());selected=new Set([r.id]);persist();attachResult(r,true);renderRecords();toast('计算完成，正在回放过程；结果已保存。');}catch(err){toast(err.message);}
  });
  $('reset').addEventListener('click',()=>{setParams(M.DEFAULTS);clearCurrent();});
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
  $('records-body').addEventListener('change',e=>{const id=e.target.dataset.select;if(!id)return;if(e.target.checked){if(selected.size>=9){e.target.checked=false;toast('一次最多比较9组实验。');return;}selected.add(id);}else selected.delete(id);renderRecords();});
  $('records-body').addEventListener('click',e=>{const detail=e.target.closest('[data-detail]'),del=e.target.closest('[data-delete]');
    if(detail)openDetail(records.find(r=>r.id===detail.dataset.detail));
    if(del){const id=del.dataset.delete,r=records.find(r=>r.id===id);if(confirm('移除“'+r.label+'”这条浏览器记录？建议先导出备份。')){records=records.filter(x=>x.id!==id);selected.delete(id);persist();renderRecords();toast('已移除记录。');}}
  });
  $('select-recent').addEventListener('click',()=>{selected=new Set(records.slice(0,9).map(r=>r.id));renderRecords();});
  $('clear-selection').addEventListener('click',()=>{selected.clear();renderRecords();});
  $('compare-measure').addEventListener('change',renderComparison);
  $('close-dialog').addEventListener('click',()=>$('record-dialog').close());
  $('record-dialog').addEventListener('click',e=>{if(e.target===$('record-dialog')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close();}});
  $('replay-record').addEventListener('click',()=>{$('record-dialog').close();showPage('lab');attachResult(detailRecord,true);});
  $('download-series').addEventListener('click',exportSeries);
  $('export-all').addEventListener('click',exportAll);
  $('export-report').addEventListener('click',exportReport);
  $('export-json').addEventListener('click',()=>download('水土流失_实验备份.json',JSON.stringify({schema:2,modelVersion:M.VERSION,notice:'未校准教学模拟；导入时按当前模型重算。',records:records.map(r=>({label:r.label,created:r.created,params:r.params,version:M.VERSION,totals:result(r).totals,balance:result(r).balance}))},null,2),'application/json'));
  $('import-json').addEventListener('change',async e=>{
    const file=e.target.files[0];if(!file)return;
    try{
      if(file.size>2*1024*1024)throw new Error('文件超过2MB上限');
      const data=JSON.parse(await file.text());
      if(data.schema!==2||!Array.isArray(data.records)||!data.records.length)throw new Error('请导入本实验室导出的JSON备份');
      if(records.length+data.records.length>MAX_RECORDS)throw new Error('导入后超过60条记录上限，请先备份并移除旧记录');
      const imported=data.records.map(safeRecord);records=[...imported,...records];selected=new Set(imported.slice(0,9).map(r=>r.id));persist();renderRecords();toast('已导入 '+imported.length+' 条记录，并按当前模型重新计算。');
    }catch(err){toast('未导入：'+err.message);}finally{e.target.value='';}
  });
  window.addEventListener('resize',()=>{drawCharts();if(page==='lab')drawLandscape(0);if(page==='compare')drawComparison(selectedRecords());});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){playing=false;if(current)updatePlayback();}});
  restore();updateLabels();renderRecords();drawCharts();drawLandscape(0);requestAnimationFrame(tick);
})();
