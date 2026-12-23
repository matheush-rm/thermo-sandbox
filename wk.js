'use strict';
// Worker da simulação. Carrega os MESMOS scripts da página com um DOM falso; depois do carregamento religa
// todos os globais aos valores da página (arrays tipados chegam como views do mesmo SharedArrayBuffer).
// A cada frame: recebe da página os globais (UI → sim), roda simFrame(), devolve os globais (sim → UI).
self.__WK=true;
(()=>{
const D=(()=>{let p;const f=function(){};
  p=new Proxy(f,{get(t,k){
      if(k===Symbol.toPrimitive)return h=>h==='number'?0:'';
      if(k===Symbol.iterator)return function*(){};
      if(k==='length')return 0;
      if(k==='then'||typeof k==='symbol')return undefined;
      return p;},
    set(){return true;},apply(){return p;},construct(){return p;}});
  return p;})();
Object.assign(self,{window:self,document:D,localStorage:{getItem(){return null;},setItem(){},removeItem(){}},
  requestAnimationFrame(){return 0;},cancelAnimationFrame(){},matchMedia(){return D;},getComputedStyle(){return D;},
  Image:function(){return D;},ResizeObserver:function(){return D;},MutationObserver:function(){return D;},
  IntersectionObserver:function(){return D;},devicePixelRatio:1,innerWidth:1280,innerHeight:800,alert(){},confirm(){return false;}});
if(typeof self.HTMLElement==='undefined')self.HTMLElement=function(){};

let ctl,G,S,objNames=[],primNames=[],wb={},wfp={},budget=40;
const fpOf=o=>{try{return JSON.stringify(o,(k,v)=>ArrayBuffer.isView(v)?'TA'+v.length:v instanceof Map?[...v]:v instanceof Set?[...v]:v);}catch{return Math.random()+'';}};

self.onmessage=async({data:m})=>{
  if(m.t==='init')try{
    ctl=m.ctl;
    for(const id of m.ids)if(!(id in self))self[id]=D; // elementos com id viram globais no navegador (acesso nomeado)
    // ajudantes de par.js primeiro: carregar os scripts reescreve a memória compartilhada, e a carga abaixo refaz a cena.
    // Quem não ficar pronto a tempo é encerrado (não pode escrever depois).
    if(!m.helper){const n=Math.min(3,(navigator.hardwareConcurrency>>1)-1),hs=[],u=new URLSearchParams(location.search);u.delete('cenario'); // ajudante não monta cena
      for(let k=0;k<n;k++)hs.push(new Promise(ok=>{const h=new Worker('wk.js?'+u),end=v=>{clearTimeout(t);if(!v)h.terminate();ok(v?1:0);},t=setTimeout(end,5000,0);
        h.onerror=()=>end(0);h.onmessage=({data:r})=>end(r.t==='pronto'&&!r.miss);h.postMessage({t:'init',helper:true,reg:m.reg,ids:m.ids,files:m.files,ctl:m.ctl});}));
      self.__parN=(await Promise.all(hs)).reduce((a,b)=>a+b,0);}
    self.__wkReg=m.reg;importScripts('boot.js');
    const names=[];
    for(const f of m.files){
      const src=await (await fetch(f)).text();
      for(const mm of src.matchAll(/(?:^|;)(let|const) /gm)) names.push(...declNames(src,mm.index+mm[0].length));
    }
    importScripts(...m.files);__shareEnd();
    if(m.helper){postMessage({t:'pronto',miss:(self.__wkMiss||[]).length});parLoop();return;}
    const ids=[...new Set(names)].filter(n=>{if(!/^[A-Za-z_$][\w$]*$/.test(n))return false;try{new Function('return '+n)();return true;}catch(e){return false;}}); // só globais reais (descarta locais de one-liners)
    G=new Function('const o={};'+ids.map(n=>`try{o.${n}=${n};}catch(e){}`).join('')+'return o;');
    const G1=new Function('n','try{return eval(n);}catch(e){}');
    const isC=new Set();for(const n of ids){try{new Function(`${n}=${n};`)();}catch(e){if(e instanceof TypeError)isC.add(n);}}
    const S0=new Function('o',ids.filter(n=>!isC.has(n)).map(n=>`if('${n}' in o)${n}=o.${n};`).join(''));
    S=o=>{const l={};for(const n in o){if(isC.has(n))inplace(G1(n),o[n]);else l[n]=o[n];}S0(l);};
    self.toast=(msg,err)=>postMessage({t:'toast',msg,err});
    postMessage({t:'names',names:ids,hit:self.__wkHit|0,miss:(self.__wkMiss||[]).slice(0,20)});
    return;
  }catch(e){postMessage({t:'err',msg:'init: '+(e&&e.stack||e)});return;}
  if(m.t==='full')try{
    S(m.v);primNames=m.prim;objNames=m.obj;
    G=new Function('const o={};'+primNames.concat(objNames).map(n=>`o.${n}=${n};`).join('')+'return o;');
    const g=G();for(const n of primNames)wb[n]=g[n];for(const n of objNames)wfp[n]=fpOf(g[n]);
    postMessage({t:'ready'});return;
  }catch(e){postMessage({t:'err',msg:'full: '+(e&&e.stack||e)});return;}
  if(m.t==='frame'){
    const v=m.v;if(m.o)Object.assign(v,m.o);S(v);
    {const g=G();for(const n in m.v)wb[n]=g[n];if(m.o)for(const n in m.o)wfp[n]=fpOf(g[n]);}
    for(const [fn,a] of m.cmd)self[fn](...a);
    Atomics.store(ctl,1,1);
    const t0=performance.now(),n0=simN;
    try{simFrame(t0,budget,()=>Atomics.load(ctl,0)!==0,m.mul);}catch(e){postMessage({t:'err',msg:String(e&&e.stack||e)});}
    {const k=simN-n0;if(k>0)simMs+=((performance.now()-t0)/k*steps-simMs)*.1;} // ms por frame equivalente (passos/frame × custo do passo)
    Atomics.store(ctl,1,0);
    const g=G(),out={t:'frame',v:{}};let o=null,of=null;
    for(const n of primNames)if(!Object.is(g[n],wb[n])){out.v[n]=g[n];wb[n]=g[n];}
    {const ch=new Set(),fs={};for(const n of objNames){const f=fpOf(g[n]);fs[n]=f;if(f!==wfp[n])ch.add(n);}
     if(ch.size){relExpand(g,objNames,ch);o={};of={};for(const n of ch){o[n]=g[n];of[n]=fs[n];wfp[n]=fs[n];}}}
    if(o){out.o=o;out.of=of;}
    try{postMessage(out);}catch(e){postMessage({t:'err',msg:'clone: '+e});}
  }
};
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
function inplace(d,s){
  if(ArrayBuffer.isView(d)) return;
  if(Array.isArray(d)){d.length=s.length;for(let i=0;i<s.length;i++)d[i]=s[i];}
  else if(d instanceof Map){d.clear();for(const [k,v] of s)d.set(k,v);}
  else if(d instanceof Set){d.clear();for(const v of s)d.add(v);}
  else if(d&&typeof d==='object'){for(const k of Object.keys(d))if(!(k in s))delete d[k];Object.assign(d,s);}
}
function pick(g,ns){const o={};for(const n of ns)o[n]=g[n];return o;}
// nomes declarados em "let a=…,b,c=…;" a partir de pos (vírgulas no nível 0, até ';' no nível 0)
function declNames(s,pos){
  const out=[];let i=pos,depth=0,expect=true;
  while(i<s.length){
    const c=s[i];
    if(expect){const m=/^\s*([A-Za-z_$][\w$]*)/.exec(s.slice(i,i+80));if(m){out.push(m[1]);i+=m[0].length;expect=false;continue;}expect=false;}
    if(c==='"'||c==="'"||c==='`'){const q=c;i++;while(i<s.length&&s[i]!==q){if(s[i]==='\\')i++;i++;}i++;continue;}
    if(c==='/'&&s[i+1]==='/'){while(i<s.length&&s[i]!=='\n')i++;continue;}
    if(c==='/'&&s[i+1]==='*'){i=s.indexOf('*/',i+2)+2;continue;}
    if(c==='('||c==='['||c==='{')depth++;
    else if(c===')'||c===']'||c==='}')depth--;
    else if(depth===0&&c===',')expect=true;
    else if(depth===0&&c===';')break;
    else if(depth===0&&c==='\n'&&/^\s*(function|const|let|class|\/\/|[A-Za-z_$][\w$.]*\s*[=(.])/.test(s.slice(i+1,i+60))&&!/[,=+\-*/?:&|(\[{]\s*$/.test(s.slice(Math.max(pos,i-3),i)))break; // ASI
    i++;
  }
  return out;
}
})();
