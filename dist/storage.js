/* Browser-local snapshot database, with atomic multi-tab conflict protection. No cloud sync. */
(function(root){
  'use strict';
  root.SoilStorage={async open(){
    const localKey='geo-soil-lab-v3';let db,revision=0;
    try{db=await new Promise((resolve,reject)=>{
      let expired=false;
      const request=indexedDB.open('geo-soil-lab-snapshots',1),timer=setTimeout(()=>{expired=true;reject(new Error('数据库超时'));},5000);
      request.onupgradeneeded=()=>request.result.createObjectStore('state');
      request.onsuccess=()=>{clearTimeout(timer);if(expired){request.result.close();return;}resolve(request.result);};
      request.onerror=()=>{clearTimeout(timer);reject(request.error);};
      request.onblocked=()=>{clearTimeout(timer);expired=true;reject(new Error('数据库占用'));};
    });}catch(_){db=null;}
    const conflict=()=>new Error('其他标签页已更新记录。请先导出本页 JSON，再刷新并合并导入，避免覆盖。');
    if(!db){
      localStorage.getItem(localKey);
      return {name:'浏览器本地存储（容量有限，请只开一个标签页）',
        read:async()=>{const raw=localStorage.getItem(localKey),data=raw?JSON.parse(raw):null;revision=data?.storageRevision||0;return data;},
        write:async state=>{
          const raw=localStorage.getItem(localKey),data=raw?JSON.parse(raw):null;
          if((data?.storageRevision||0)!==revision)throw conflict();
          localStorage.setItem(localKey,JSON.stringify({...state,storageRevision:revision+1}));revision++;
        }};
    }
    db.onversionchange=()=>db.close();
    return {name:'浏览器本地数据库',read:()=>new Promise((resolve,reject)=>{
      const tx=db.transaction('state','readonly'),request=tx.objectStore('state').get('workspace');let data;
      request.onsuccess=()=>{data=request.result;};
      tx.oncomplete=()=>{
        revision=data?.storageRevision||0;
        if(data){resolve(data);return;}
        try{const raw=localStorage.getItem(localKey);resolve(raw?JSON.parse(raw):null);}catch(err){reject(err);}
      };
      tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);
    }),write:state=>new Promise((resolve,reject)=>{
      const tx=db.transaction('state','readwrite'),store=tx.objectStore('state'),request=store.get('workspace');let reason;
      request.onsuccess=()=>{
        if((request.result?.storageRevision||0)!==revision){reason=conflict();tx.abort();return;}
        store.put({...state,storageRevision:revision+1},'workspace');
      };
      tx.oncomplete=()=>{revision++;resolve();};
      tx.onabort=()=>reject(reason||tx.error||new Error('保存中断'));tx.onerror=()=>reject(tx.error);
    })};
  }};
})(window);
