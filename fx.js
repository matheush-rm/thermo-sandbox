// ================= materiais/ferramentas de caos =================
// gelo-nove, cristal, nitinol (memória de forma), portais, meteoro; inversor de tempo
const G9T=new Uint8Array(NM);for(const m of [AGUA,SALMOURA,VAPOR,NUVEM,GRANIZO,GELO])G9T[m]=1;
const MEMO_AF=343.15; // nitinol volta à forma acima de ~70 °C
const portA=new Int32Array(N),portB=new Int32Array(N);
const sameTk=(i,j)=>!(tkN&&tkM[i]!==tkM[j]);
const movable=j=>{const k=kind[mat[j]];return (k===LIQ||k===POW||k===MOV)&&!bod[j];};

// ---- meteoro ----
const metW=new Float32Array(256),metArm=new Uint8Array(256),metVx=new Float32Array(256),metVy=new Float32Array(256);let metId=0;
function meteorLaunch(cx,cy){
  if(meteorLaunch.s===strokeId)return; meteorLaunch.s=strokeId; // um por clique
  const r=Math.max(1,Math.min(brush,7)),dir=rnd()<.5?-1:1;
  let sx=cx-(cy-4-r)*.55*dir,sy=4+r;
  sx=Math.max(2+r,Math.min(W-3-r,sx));
  let vx=cx-sx,vy=cy-sy;const d=Math.hypot(vx,vy)||1;vx=vx/d*FLY_MAX;vy=vy/d*FLY_MAX;
  metId=metId>=255?1:metId+1;const id=metId;let n=0;
  for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
    if(dx*dx+dy*dy>r*r+r*.8)continue;
    const x=Math.round(sx)+dx,y=Math.round(sy)+dy;if(x<1||x>W-2||y<1||y>H-2)continue;
    const i=y*W+x;if(kind[mat[i]]!==GAS||tkM[i])continue;
    setCell(i,METEORO,1500);life[i]=id;pvx[i]=vx;pvy[i]=vy;n++;
  }
  metW[id]=.15*n;metArm[id]=n?1:0;metVx[id]=vx;metVy[id]=vy;flyOn=true;fxAny=1; // energia de impacto reduzida à escala: 0,15 kg TNT por célula
}

function meteorImpact(id,i0){ // vaporiza o meteorito inteiro numa explosão só (sem estilhaços incandescentes sobrando)
  metArm[id]=0;let n=0;
  for(let i=W;i<N-W;i++)if(mat[i]===METEORO&&life[i]===id)n++;
  const w=metW[id]/Math.max(1,n);
  for(let i=W;i<N-W;i++)if(mat[i]===METEORO&&life[i]===id){pvx[i]=0;pvy[i]=0;life[i]=0;detonate(i,w);}
  detonate(i0,0);
}
// ---- inversor de tempo: anel de quadros do estado local, rebobinado só sob o pincel ----
const TR_N=40,TR_EVERY=6;
const trMat=[],trT=[],trGd=[],trLife=[],trPx=[],trPy=[],trHome=[];
for(let k=0;k<TR_N;k++){trMat.push(new Uint8Array(N));trT.push(new Float32Array(N));trGd.push(new Float32Array(N));trLife.push(new Uint8Array(N));trPx.push(new Float32Array(N));trPy.push(new Float32Array(N));trHome.push(new Int32Array(N));}
let trHead=-1,trCount=0,trTick=0,trCur=-1,trStroke=-1,trBack=0;
function timeReset(){trHead=-1;trCount=0;trTick=0;trBack=0;}
function timeRecord(){
  if(trBack>0){trBack--;return;} // rebobinando: não grava
  if(++trTick<TR_EVERY)return;trTick=0;
  trHead=(trHead+1)%TR_N;if(trCount<TR_N)trCount++;
  trMat[trHead].set(mat);trT[trHead].set(T);trGd[trHead].set(gd);trLife[trHead].set(life);trPx[trHead].set(pvx);trPy[trHead].set(pvy);trHome[trHead].set(homeA);
}
function timeRewind(cx,cy){
  if(!trCount)return;
  if(trStroke!==strokeId){trStroke=strokeId;trCur=0;} // trCur = quadros para trás
  trBack=3;
  if(trCur<trCount-1)trCur++;
  const k=(trHead-trCur+TR_N*2)%TR_N,M=trMat[k],TT=trT[k],G=trGd[k],L=trLife[k],X=trPx[k],Y=trPy[k],Hm=trHome[k];
  const r=brush,r2=r*r+r*.8;
  for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
    if(!brushSq&&dx*dx+dy*dy>r2)continue;
    const x=cx+dx,y=cy+dy;if(x<1||x>W-2||y<1||y>H-2)continue;
    const i=y*W+x;if(bod[i]||tkM[i]||isWall(mat[i])||isWall(M[i]))continue;
    mat[i]=M[i];T[i]=TT[i];tOld[i]=TT[i];gd[i]=G[i];life[i]=L[i];pvx[i]=X[i];pvy[i]=Y[i];homeA[i]=Hm[i];lat[i]=0;st[i]=0;ion[i]=0;
    if(kind[M[i]]===GAS&&molar[M[i]]>0){const p=G[i]*RG*TT[i]/molar[M[i]];P[i]=p;pp[i]=p;}else pp[i]=P[i];
    if(X[i]||Y[i])flyOn=true;
  }
  vAny=1;fxAny=1;
}

// ---- passo ----
function fxStep(){
  timeRecord();
  if(!fxAny)return;
  let any=0,nA=0,nB=0;
  for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){const i=y*W+x,m=mat[i];
    if(!FXM[m])continue; any=1;
    if(m===PORTA){portA[nA++]=i;continue;}
    if(m===PORTB){portB[nB++]=i;continue;}
    if(mv[i]===stamp)continue;
    if(m===GELO9){ // núcleo de cristalização: toda água vizinha vira gelo-nove
      for(const j of [i-1,i+1,i-W,i+W]){const mj=mat[j];
        if(G9T[mj]&&sameTk(i,j)&&rnd()<.5){const g=kind[mj]===GAS;convert(j,GELO9);if(g)gd[j]=0;if(T[j]>300)T[j]=300;mv[j]=stamp;}}
    }
    else if(m===CRISTAL){ // dendrito: cresce numa célula de salmoura que só toca um cristal
      if(rnd()<.08){const j=nbOf(i,rnd());
        if(mat[j]===SALMOURA&&T[j]<370&&sameTk(i,j)&&(mat[j-1]===CRISTAL)+(mat[j+1]===CRISTAL)+(mat[j-W]===CRISTAL)+(mat[j+W]===CRISTAL)===1){
          convert(j,CRISTAL);T[j]+=1;mv[j]=stamp;}}
    }
    else if(m===MEMOP){ // nitinol amassado quente voa de volta à posição original
      const h=homeA[i];if(h<0||T[i]<MEMO_AF)continue;
      if(h===i){pvx[i]=0;pvy[i]=0;convert(i,MEMO);homeA[i]=h;continue;}
      const hx=h%W,hy=(h/W)|0,dx=hx-x,dy=hy-y,d=Math.hypot(dx,dy);
      if(d>2){const v=Math.min(2.5,d*.4);pvx[i]=dx/d*v;pvy[i]=dy/d*v;flyOn=true;continue;}
      pvx[i]=0;pvy[i]=0;
      const j=Math.abs(dx)>=Math.abs(dy)?i+Math.sign(dx):i+Math.sign(dy)*W,k=kind[mat[j]];
      if((k===GAS||k===LIQ||mat[j]===MEMOP)&&!bod[j]&&sameTk(i,j)){swapRaw(i,j);mv[j]=stamp;
        if(j===h){convert(j,MEMO);homeA[j]=h;}}
    }
    else if(m===METEORO){ // armado: rastro de fogo e explosão ao bater
      const id=life[i];if(!id||!metArm[id])continue;
      const vx=metVx[id],vy=metVy[id],s=Math.hypot(vx,vy);
      pvx[i]=vx;pvy[i]=vy;flyOn=true; // sem arrasto enquanto cai: só para ao bater
      let hit=false;
      for(const j of [i-1,i+1,i-W,i+W]){const mj=mat[j],k=kind[mj]; // chão de verdade: sólido, líquido ou grão apoiado (não poeira no ar)
        if(k===GAS||mj===METEORO)continue;
        if(k===FIX||k===LIQ||kind[mat[j+W]]!==GAS||isWall(mj)){hit=true;break;}}
      if(hit){meteorImpact(id,i);continue;}
      const b=i-Math.round(vx/s)-Math.round(vy/s)*W;
      if(mat[b]===AR&&rnd()<.2){setCell(b,FOGO,1200);life[b]=4+(rnd()*8|0);}
    }
  }
  if(nA&&nB){portal(portA,nA,portB,nB);portal(portB,nB,portA,nA);}
  fxAny=any;
}
// tudo que encosta num portal sai pelo outro, com o embalo voltado para fora
function portal(src,ns,dst,nd){
  for(let a=0;a<ns;a++){const p=src[a];
    for(const j of [p-1,p+1,p-W,p+W]){
      if(mv[j]===stamp||!sameTk(p,j))continue;const k=kind[mat[j]];
      if(k===GAS){if(mat[j]===AR||rnd()>.08)continue;}else if(!movable(j)||rnd()>.6)continue;
      const b=dst[(rnd()*nd)|0],o=(rnd()*4)|0;
      for(let t=0;t<4;t++){const e=[b-W,b+1,b+W,b-1][(o+t)&3];
        if(kind[mat[e]]!==GAS||mv[e]===stamp||!sameTk(b,e))continue;
        const s=Math.max(.6,Math.hypot(pvx[j],pvy[j])),ex=(e%W)-(b%W),ey=((e/W)|0)-((b/W)|0);
        swapRaw(j,e);if(k!==GAS){pvx[e]=ex*s;pvy[e]=ey*s;flyOn=true;}
        mv[e]=stamp;break;}
    }
  }
}
