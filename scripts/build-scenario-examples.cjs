'use strict';
const fs=require('node:fs'),path=require('node:path');
const R=require('../dist/records.js'),T=require('../dist/tutor.js'),W=require('../dist/workbench.js');
const root=path.resolve(__dirname,'..','..');
const template=JSON.parse(fs.readFileSync(path.join(__dirname,'..','dist','portable-template.js'),'utf8').match(/window\.SoilPortableTemplate=([\s\S]*);\s*$/)[1]);
for(const id of ['practice','disturbance']){
  const task=T.TASKS.find(x=>x.id===id),label=id==='practice'?'治理措施':'人为扰动';
  const records=task.runs.map((p,i)=>{
    const r=R.create(p,task.title+' '+(i+1),{question:task.question});
    r.group=label+'教学情景';r.batchId='example-'+id;r.batchLabel=task.title+' · 模型示例';
    return r;
  });
  const out=path.join(root,'水土流失_'+label+'对照示例_v0.6.4.html');
  fs.writeFileSync(out,W.portable(template,records),'utf8');
  console.log(path.basename(out)+': '+records.length+'条未校准模型示例');
}
