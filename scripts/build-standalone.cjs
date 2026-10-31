'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),dist=path.join(root,'dist');
let html=fs.readFileSync(path.join(dist,'index.html'),'utf8').replace(/^\uFEFF/,'');
const scripts=[];
html=html.replace(/<script defer src="([^"]+)"><\/script>/g,(_,file)=>{
  scripts.push(fs.readFileSync(path.join(dist,file),'utf8').replace(/^\uFEFF/,'').replace(/<\/script/gi,'<\\/script'));return '';
});
html=html.replace('<link rel="stylesheet" href="styles.css">',()=>'<style>'+fs.readFileSync(path.join(dist,'styles.css'),'utf8').replace(/^\uFEFF/,'')+'</style>');
const escape=s=>s.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
html=html.replace('<a href="model-notes.md" target="_blank">本原型方程、参数与检查说明 ↗</a>',()=>'<details><summary>本原型方程、参数与检查说明</summary><pre class="embedded-notes" style="white-space:pre-wrap;font:12px/1.9 sans-serif;overflow-wrap:anywhere">'+escape(fs.readFileSync(path.join(dist,'model-notes.md'),'utf8'))+'</pre></details>');
html=html.replace(/<a class="button secondary" href="standalone.html"[^>]*>[^<]*<\/a>/,'<span class="mode-badge">你正在使用单文件版 · 可直接复制这个 HTML 文件分享</span>');
html=html.replace('</body>',()=>scripts.map(s=>'<script>\n'+s+'\n</script>').join('\n')+'\n</body>');
if(/(?:src|href)="(?:styles\.css|(?:model|app|tutor|records|storage)\.js|model-notes\.md|standalone\.html)"/.test(html))throw Error('Standalone still depends on local assets');
fs.writeFileSync(path.join(dist,'standalone.html'),html,'utf8');
console.log('standalone.html: '+Buffer.byteLength(html)+' bytes, '+scripts.length+' embedded scripts, no local dependencies.');

