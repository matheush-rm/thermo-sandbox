'use strict';
// Paralelismo de dados: o worker da simulação (wk.js) divide laços independentes por linha com ajudantes (outros workers sobre a
// mesma memória). Cada tarefa tem PAR_NC fatias fixas: o resultado não depende de quantos ajudantes existem.
// Núcleo = f(lo,hi,fatia): só pode usar constantes, arrays const (memória compartilhada) e PARG — nunca globais "let", que
// nos ajudantes ficam com o valor do carregamento. Reduções: PRES[fatia*8+k].
// Sem ajudantes (página sem isolamento), par() roda tudo aqui mesmo.
const PAR_NC=8,PARG=new Float64Array(16),PRES=new Float64Array(PAR_NC*8);
const PCT=new Int32Array(64); // [0] geração, [16] geração<<10|próxima fatia, [32] fatias prontas, [48] núcleo, [49] n
const PK=[];
function parKernel(f){return PK.push(f)-1;}
function parWork(g){
  for(;;){
    const w=Atomics.load(PCT,16);if(w>>>10!==g||(w&1023)>=PAR_NC)return;
    if(Atomics.compareExchange(PCT,16,w,w+1)!==w)continue;
    const c=w&1023,n=PCT[49]; // fatia reservada: argumentos não mudam até ela terminar
    try{PK[PCT[48]]((n*c/PAR_NC)|0,(n*(c+1)/PAR_NC)|0,c);}
    finally{Atomics.add(PCT,32,1);} // erro num núcleo não pode prender quem espera na barreira
  }
}
function par(k,n){
  if(!self.__parN){const f=PK[k];for(let c=0;c<PAR_NC;c++)f((n*c/PAR_NC)|0,(n*(c+1)/PAR_NC)|0,c);return;}
  const g=(PCT[0]+1)&0x1fffff;
  PCT[48]=k;PCT[49]=n;Atomics.store(PCT,32,0);Atomics.store(PCT,16,g<<10);Atomics.store(PCT,0,g);Atomics.notify(PCT,0);
  parWork(g);
  while(Atomics.load(PCT,32)<PAR_NC);
}
function parSum(k){let s=0;for(let c=0;c<PAR_NC;c++)s+=PRES[c*8+k];return s;}
function parMax(k){let s=0;for(let c=0;c<PAR_NC;c++)if(PRES[c*8+k]>s)s=PRES[c*8+k];return s;}
function parLoop(){ // ajudante: espera curta ativa entre tarefas seguidas, depois dorme (sem gastar CPU com a sim parada)
  let last=0;
  for(;;){
    let g=Atomics.load(PCT,0);
    for(let s=0;g===last&&s<3000;s++)g=Atomics.load(PCT,0);
    if(g===last){Atomics.wait(PCT,0,last);continue;}
    last=g;parWork(g);
  }
}
