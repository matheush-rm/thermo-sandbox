'use strict';
// Lado da página do worker (wk.js): a simulação roda em outra thread; a página só desenha e trata a interface.
// Sincronização por frame (um frame em voo): a página manda os globais, o worker simula e devolve os dele.
// Merge na volta: global que a página alterou desde o envio (UI) fica com o valor da página; o resto vem do worker.
// Objetos (listas, mapas) vão juntos, como um grafo só (preserva referências cruzadas), e só quando mudam.
// Eventos discretos da UI (clique, tecla, …) esperam o passo em andamento terminar: a página mexe na grade sozinha.
let wkOn=false,wkLoading=false; // wkLoading: worker carregando (reescreve a cena inicial) → página não simula
const WK_FILES=['par.js','sim.js','air.js','grav.js','rad.js','tk.js','mech.js','mundo.js','em.js','fx.js'];
const WK_STATIC=new Set(['IC','D','DESC','EL','MODES','SUB','GROUPS','MAT_GROUPS']); // tabelas fixas grandes
const WK_SKIP=new Set(['img','u32','undoS','redoS','wkOn','last','fps']); // só da página
let wkTick=()=>{};
// nomes cujos objetos compartilham sub-objetos (ex.: bodies ↔ BY ↔ groups) vão sempre juntos, senão as referências se partem
function relExpand(g,names,set){
  const owner=new Map(),par={};const f=n=>par[n]===n?n:(par[n]=f(par[n]));
  for(const n of names)par[n]=n;
  const see=(v,n,d)=>{if(!v||typeof v!=='object'||ArrayBuffer.isView(v))return;const o=owner.get(v);
    if(o!==undefined){if(o!==n)par[f(o)]=f(n);return;}owner.set(v,n);if(d>=2)return;
    if(v instanceof Map){for(const x of v.values())see(x,n,d+1);}else if(v instanceof Set){for(const x of v)see(x,n,d+1);}
    else if(Array.isArray(v)){for(let i=0;i<v.length&&i<4096;i++)see(v[i],n,d+1);}else for(const k in v)see(v[k],n,d+1);};
  for(const n of names)see(g[n],n,0);
  const roots=new Set([...set].map(f));for(const n of names)if(roots.has(f(n)))set.add(n);return set;
}

(()=>{
  if(!self.__shareEnd) return; // sem isolamento: modo único
  __shareEnd();
  const ctl=new Int32Array(new SharedArrayBuffer(8)); // [0] página pede pausa, [1] worker simulando
  const w=new Worker('wk.js'+location.search);
  let lastD=performance.now(),G,S,isConst,prim=[],obj=[],base={},fpB={},inFlight=false,cmd=[];
  const fpOf=o=>{try{return JSON.stringify(o,(k,v)=>ArrayBuffer.isView(v)?'TA'+v.length:v instanceof Map?[...v]:v instanceof Set?[...v]:v);}catch{return Math.random()+'';}};
  const pick=(g,ns)=>{const o={};for(const n of ns)o[n]=g[n];return o;};
  const isPrim=v=>v===null||typeof v!=='object'&&typeof v!=='function'||ArrayBuffer.isView(v)&&v.buffer instanceof SharedArrayBuffer;
  function inplace(d,s){ // const da página: atualiza o conteúdo (não dá para religar)
    if(ArrayBuffer.isView(d)) return;
    if(Array.isArray(d)){d.length=s.length;for(let i=0;i<s.length;i++)d[i]=s[i];}
    else if(d instanceof Map){d.clear();for(const [k,v] of s)d.set(k,v);}
    else if(d instanceof Set){d.clear();for(const v of s)d.add(v);}
    else if(d&&typeof d==='object'){for(const k of Object.keys(d))if(!(k in s))delete d[k];Object.assign(d,s);}
  }
  function apply(o){const lets={};for(const n in o){if(isConst.has(n))inplace(G1(n),o[n]);else lets[n]=o[n];}S(lets);}
  let G1;
  // objetos da página só mudam por interação; o render reescreve caches neles todo frame (não conta como mudança)
  let uiDirty=false;
  const lock=()=>{
    uiDirty=true;
    if(!wkOn||!Atomics.load(ctl,1)) return;
    Atomics.store(ctl,0,1);const t=performance.now();
    while(Atomics.load(ctl,1)&&performance.now()-t<300){}
  };
  for(const ev of ['pointerdown','pointerup','click','dblclick','input','change','keydown','keyup','wheel','drop','contextmenu'])
    addEventListener(ev,lock,true);
  for(const ev of ['pointermove','pointerleave','pointercancel','keypress'])addEventListener(ev,()=>{uiDirty=true;},true);
  self.simLock=lock;
  w.onerror=e=>console.warn('worker',e.message);
  w.onmessage=({data:m})=>{
    if(m.t==='toast'){toast(m.msg,m.err);return;}
    if(m.t==='err'){console.error('[worker]',m.msg);return;}
    if(m.t==='names'){
      console.info('buffers compartilhados: '+m.hit+'/'+__shareReg.size+(m.miss.length?' (worker privado: '+m.miss.join(' ')+')':''));
      const names=m.names.filter(n=>!WK_SKIP.has(n));
      G=new Function('const o={};'+names.map(n=>`try{o.${n}=${n};}catch(e){}`).join('')+'return o;');
      G1=new Function('n','try{return eval(n);}catch(e){}');
      // const × let na página: tentar reatribuir o próprio valor lança TypeError em const
      isConst=new Set();
      for(const n of names){try{new Function(`${n}=${n};`)();}catch(e){if(e instanceof TypeError)isConst.add(n);}}
      const lets=names.filter(n=>!isConst.has(n));
      S=new Function('o',lets.map(n=>`if('${n}' in o)${n}=o.${n};`).join(''));
      const g=G(),full={};
      for(const n of names){const v=g[n];
        if(typeof v==='function'||v===undefined&&!(n in g))continue;
        if(v instanceof Node||v instanceof CanvasRenderingContext2D)continue;
        if(ArrayBuffer.isView(v)&&isConst.has(n))continue; // array const: já é a mesma memória, nunca religa
        try{structuredClone(v);}catch{continue;}
        full[n]=v;if(isPrim(v))prim.push(n);else if(!WK_STATIC.has(n))obj.push(n);} // tabelas estáticas: vão só no início
      w.postMessage({t:'full',v:full,prim,obj});
      G=new Function('const o={};'+prim.concat(obj).map(n=>`o.${n}=${n};`).join('')+'return o;');
      for(const n of prim)base[n]=g[n];for(const n of obj)fpB[n]=fpOf(g[n]);
      return;
    }
    if(m.t==='ready'){
      // pintura vira comando para o worker (executado antes dos passos do próximo frame)
      for(const fn of ['paintAt','paintLine']){self[fn]=(...a)=>{cmd.push([fn,a]);};}
      wkOn=true;wkLoading=false;console.info('sim em worker: '+prim.length+' escalares, '+obj.length+' objetos');return;
    }
    if(m.t==='frame'){
      const tq=performance.now();inFlight=false;
      const g=G(),lets={};
      // escalar que a página mudou desde o envio fica com a página (vai no próximo envio); senão vale o do worker
      for(const n in m.v)if(Object.is(g[n],base[n])){lets[n]=m.v[n];base[n]=m.v[n];}
      S(lets);
      if(m.o&&(!uiDirty||Object.keys(m.o).every(n=>fpOf(g[n])===fpB[n]))){for(const n in m.o)fpB[n]=m.of[n];apply(m.o);} // conflito com a UI: página vence (manda no próximo)
      if(performance.now()-lastD>=16)wkTick(); // worker livre e já passou um frame: segue sem esperar o rAF
      self.wkSyncMs=(self.wkSyncMs||0)*.9+(performance.now()-tq)*.1;
    }
  };
  wkLoading=true;w.postMessage({t:'init',reg:__shareReg,ctl,ids:[...document.querySelectorAll('[id]')].map(e=>e.id),files:WK_FILES});
  wkTick=()=>{
    if(inFlight) return;
    const tq=performance.now(),g=G(),dv={};let o=null;
    for(const n of prim)if(!Object.is(g[n],base[n])){dv[n]=g[n];base[n]=g[n];}
    if(uiDirty){uiDirty=false;const ch=new Set(),fs={};for(const n of obj){const f=fpOf(g[n]);fs[n]=f;if(f!==fpB[n])ch.add(n);}
      if(ch.size){relExpand(g,obj,ch);o={};for(const n of ch){o[n]=g[n];fpB[n]=fs[n];}}} // mudados + relacionados, num clone só
    const now=performance.now(),mul=Math.min(3,(now-lastD)/16.667);lastD=now;
    const msg={t:'frame',v:dv,cmd,mul};cmd=[];if(o)msg.o=o;
    Atomics.store(ctl,0,0);
    inFlight=true;w.postMessage(msg);
    self.wkSendMs=(self.wkSendMs||0)*.9+(performance.now()-tq)*.1;
  };
})();
