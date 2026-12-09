// ================= materiais/ferramentas de caos =================
// gelo-nove, cristal, nitinol (memória de forma), portais, meteoro; inversor de tempo
const G9T=new Uint8Array(NM);for(const m of [AGUA,SALMOURA,VAPOR,NUVEM,GRANIZO,GELO])G9T[m]=1;
const MEMO_AF=343.15; // nitinol volta à forma acima de ~70 °C
const portA=new Int32Array(N),portB=new Int32Array(N);
const sameTk=(i,j)=>!(tkN&&tkM[i]!==tkM[j]);
const movable=j=>{const k=kind[mat[j]];return (k===LIQ||k===POW||k===MOV)&&!bod[j];};

// ---- meteoro ----
// Escala: g = 0,04 célula/passo² ⇒ dt ≈ 0,02 s; 1 célula/passo ≈ 5 m/s. A grade só mostra até FLY_MAX (~25 m/s),
// mas a física usa a velocidade real escolhida (metV): gravidade, arrasto do ar, aquecimento do ar e energia ½mv² no impacto.
const MET_DT=Math.sqrt(.04*DX/G0),CELL_V=DX/MET_DT,CELL_VOL=DX*DX*DX,RHO_MET=7800;
const metArm=new Uint8Array(256),metVx=new Float32Array(256),metVy=new Float32Array(256),metM=new Float32Array(256),metR=new Float32Array(256);let metId=0;
function meteorLaunch(cx,cy){
  if(meteorLaunch.s===strokeId)return; meteorLaunch.s=strokeId; // um por clique
  const r=Math.max(1,Math.min(brush,7)),dir=rnd()<.5?-1:1;
  let sx=cx-(cy-4-r)*.55*dir,sy=4+r;
  sx=Math.max(2+r,Math.min(W-3-r,sx));
  let ux=cx-sx,uy=cy-sy;const d=Math.hypot(ux,uy)||1;ux/=d;uy/=d;
  metId=metId>=255?1:metId+1;const id=metId;let n=0;
  for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
    if(dx*dx+dy*dy>r*r+r*.8)continue;
    const x=Math.round(sx)+dx,y=Math.round(sy)+dy;if(x<1||x>W-2||y<1||y>H-2)continue;
    const i=y*W+x;if(kind[mat[i]]!==GAS||tkM[i])continue;
    setCell(i,METEORO,293.15);life[i]=id;n++;
  }
  metVx[id]=ux*metV;metVy[id]=uy*metV;metM[id]=n*RHO_MET*CELL_VOL;metR[id]=Math.sqrt(n/Math.PI)*DX;metArm[id]=n?1:0;flyOn=true;fxAny=1;
}
function meteorFly(){ // por meteoro armado: gravidade + arrasto (½ρCdAv²) com velocidade real
  for(let id=1;id<256;id++){if(!metArm[id])continue;
    let vx=metVx[id],vy=metVy[id];vy+=G0*gm*MET_DT;
    const v=Math.hypot(vx,vy),a=3*1.2*v*v/(8*RHO_MET*Math.max(metR[id],.05)),f=Math.max(0,1-a*MET_DT/Math.max(v,1e-6));
    metVx[id]=vx*f;metVy[id]=vy*f;}
}
// impacto: E = ½mv². Fração vira onda de choque (cresce com a velocidade; < ~300 m/s só empurra);
// o resto vira calor no meteoro e no alvo junto ao ponto de contato (água ferve/explode em vapor, areia vira vidro, ferro funde ou vaporiza)
function meteorImpact(id,i,j){
  metArm[id]=0;
  const vx=metVx[id],vy=metVy[id],v=Math.hypot(vx,vy),E=.5*metM[id]*v*v;
  const fb=v<300?0:Math.min(.5,(v-300)/2000),Eh=E*(1-fb);
  // calor no meteoro (40%)
  let n=0;for(let q=W;q<N-W;q++)if(mat[q]===METEORO&&life[q]===id)n++;
  const dTm=.4*Eh/Math.max(1,n)/(CvA[METEORO]*1e6*CELL_VOL);
  const s=Math.min(FLY_MAX,v/CELL_V),ux=v?vx/v:0,uy=v?vy/v:1;
  for(let q=W;q<N-W;q++)if(mat[q]===METEORO&&life[q]===id){life[q]=0;T[q]=Math.min(6000,T[q]+dTm);pvx[q]=ux*s;pvy[q]=uy*s;}
  // calor no alvo (60%), pesado pela proximidade do ponto de contato
  const R=Math.ceil(metR[id]/DX)+3,jx=j%W,jy=(j/W)|0;let sw=0;
  const L=[];
  for(let dy=-R;dy<=R;dy++)for(let dx=-R;dx<=R;dx++){const x=jx+dx,y=jy+dy;if(x<1||x>W-2||y<1||y>H-2)continue;
    const c=y*W+x,m=mat[c];if(kind[m]===GAS||m===METEORO||isWall(m)||bod[c])continue;const d2=dx*dx+dy*dy;if(d2>R*R)continue;
    const w=1/(1+d2);L.push(c,w);sw+=w;}
  for(let k=0;k<L.length;k+=2){const c=L[k],dT=.6*Eh*L[k+1]/sw/(CvA[mat[c]]*1e6*CELL_VOL);T[c]=Math.min(6000,T[c]+dT);}
  const Wt=fb*E/4.184e6; // kg de TNT equivalente
  if(Wt>.02)detonate(i,Wt);
  flyOn=true;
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
  meteorFly();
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
      const vx=metVx[id],vy=metVy[id],v=Math.hypot(vx,vy),s=Math.min(FLY_MAX,v/CELL_V)/Math.max(v,1e-6);
      pvx[i]=vx*s;pvy[i]=vy*s;flyOn=true; // velocidade real na tela, limitada pela grade
      let hit=-1;
      for(const j of [i-1,i+1,i-W,i+W]){const mj=mat[j],k=kind[mj]; // chão de verdade: sólido, líquido ou grão apoiado (não poeira no ar)
        if(k===GAS||mj===METEORO)continue;
        if(k===FIX||k===LIQ||kind[mat[j+W]]!==GAS||isWall(mj)){hit=j;break;}}
      if(hit>=0){meteorImpact(id,i,hit);continue;}
      const b=i-Math.round(vx/v)-Math.round(vy/v)*W; // ar comprimido na frente/atrás aquece: T ≈ v²/2cp
      if(kind[mat[b]]===GAS&&b!==i){const ts=293+v*v/2010;if(ts>T[b])T[b]=ts;if(ts>1300&&mat[b]===AR&&rnd()<.3){setCell(b,FOGO,ts);life[b]=4+(rnd()*8|0);}}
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
