'use strict';
// Página isolada (COOP/COEP, servida por http): todo array tipado criado durante o carregamento dos scripts
// (new XArray(n)) nasce num SharedArrayBuffer, para o worker (wk.js) simular sobre a mesma memória.
// sync.js desliga isto ao fim do carregamento. Sem isolamento: nada muda (modo único, sim na página).
(()=>{
  if(!self.crossOriginIsolated||location.protocol==='file:') return;
  const L=[Int8Array,Uint8Array,Int16Array,Uint16Array,Int32Array,Uint32Array,Float32Array,Float64Array];
  const orig={},reg=new Map(),occ=new Map();self.__shareReg=reg;
  // chave = local da alocação no fonte (url:linha:col) + ordem; o worker refaz o mesmo carregamento e pega o mesmo buffer
  const keyOf=()=>{const l=(new Error().stack||'').split('\n')[3]||'';const m=/(\S+:\d+:\d+)\)?\s*$/.exec(l);const k=m?m[1]:'?';const n=(occ.get(k)||0)+1;occ.set(k,n);return k+'#'+n;};
  for(const C of L){
    const F=function(a,b,c){
      if(new.target===undefined) return C(a,b,c); // lança o mesmo TypeError do original
      if(typeof a==='number'){
        const k=keyOf();
        if(self.__WK){const r=self.__wkReg.get(k);if(r&&r[0]===C.name&&r[1]===a){self.__wkHit=(self.__wkHit||0)+1;return new C(r[2]);}self.__wkMiss=(self.__wkMiss||[]);self.__wkMiss.push(k);return new C(a);} // worker: mesmo buffer da página
        const sb=new SharedArrayBuffer(a*C.BYTES_PER_ELEMENT);reg.set(k,[C.name,a,sb]);return new C(sb);}
      return arguments.length>1?new C(a,b,c):new C(a);
    };
    F.prototype=C.prototype;F.BYTES_PER_ELEMENT=C.BYTES_PER_ELEMENT;F.from=C.from.bind(C);F.of=C.of.bind(C);
    Object.defineProperty(F,'name',{value:C.name});
    orig[C.name]=C;self[C.name]=F;
  }
  self.__shareEnd=()=>{for(const k in orig)self[k]=orig[k];};
})();
