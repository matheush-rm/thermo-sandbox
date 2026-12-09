// ================= materiais/ferramentas de caos =================
// cristal, portais, meteoro; inversor de tempo
const portA=new Int32Array(N),portB=new Int32Array(N);
// ---- cristal ----
// Floco: semente (força ∝ √massa do pedaço) solta 6 braços retos a ~60° com desvio aleatório (ângulo qualquer, traçado a partir da origem do braço);
// braço é um prisma que afina até a ponta e solta galhos a ~±60° com desvio (até 2 níveis). Tamanho limitado pelo comprimento dos braços.
const crR=new Uint8Array(N),crSd=new Uint8Array(N),crD=new Uint8Array(N),crK=new Uint8Array(N),crN=new Uint8Array(N),crOx=new Int16Array(N),crOy=new Int16Array(N); // força restante na espinha (p/ rebrotar), semente (orientação+1), direção (ângulo/256; na semente: rotação do floco), nível, passos dados, origem do braço
const CCOS=new Float32Array(256),CSIN=new Float32Array(256);for(let a=0;a<256;a++){CCOS[a]=Math.cos(a*Math.PI/128);CSIN[a]=Math.sin(a*Math.PI/128);} // ângulo em 1/256 de volta
const crH=(i,a)=>{let h=(i*374761393+a*668265263)|0;h=Math.imul(h^h>>>13,1274126177);return ((h^h>>>16)>>>0)/4294967296;}; // aleatório fixo por célula (rebrota igual)
const crArmA=(i,a)=>(crD[i]+a*43+((crH(i,a)-.5)*16|0))&255; // braço a da semente: ~60° ± 11°
const crArmL=(i,a)=>crSL[i]*(.7+.5*crH(i,a+9))|0;
const crBrA=(i,s)=>(crD[i]+(s?1:-1)*(43+((crH(i,s+20)-.5)*22|0)))&255; // galho: ±60° ± 15°
const CR_HW=[3,1,0],CR_BR=6; // comprimento do braço, meia-espessura máx. por nível, passo entre galhos
const crPass=j=>mat[j]===CRISTAL||crFree(j);
function crFree(j){const m=mat[j],k=kind[m];return (k===GAS||k===LIQ)&&!isWall(m)&&T[j]<370;}
function crPut(j,i){const g=kind[mat[j]]===GAS;convert(j,CRISTAL);if(g)gd[j]=0;T[j]+=1;mv[j]=stamp;crS[j]=1;crL[j]=0;crR[j]=0;crSd[j]=0;}
// força = base: a cada CR_TICK passos rotula os pedaços de cristal (vizinhança 8); pedaço sem semente (recém-pintado,
// arrancado ou que perdeu a semente) recomeça como floco novo a partir do ponto mais grosso (base), com braço ∝ cristal
// num disco de raio CR_BR0 em volta da base: base grossa → braços longos; lasca fina → quase não cresce
const crSL=new Uint8Array(N),crLab=new Int32Array(N),crStk=new Int32Array(N);let crGen=0,crTick=0;
const CR_TICK=20,CR_MIN=6,CR_MAX=60,CR_BR0=4,CR_PER=1.1; // braço = CR_MIN + CR_PER·(células na base), teto CR_MAX
function crBase(i){let c=0;for(let dy=-CR_BR0;dy<=CR_BR0;dy++)for(let dx=-CR_BR0;dx<=CR_BR0;dx++){if(dx*dx+dy*dy>CR_BR0*CR_BR0+1)continue;const j=i+dy*W+dx;if(j>=0&&j<N&&mat[j]===CRISTAL)c++;}return c;}
function crLabel(){
  if(++crGen>2e9){crGen=1;crLab.fill(0);}
  const g=crGen;
  for(let i0=W;i0<N-W;i0++){if(mat[i0]!==CRISTAL||crLab[i0]===g)continue;
    let sp=0,seeded=0;crStk[sp++]=i0;crLab[i0]=g;
    const cells=[];
    while(sp){const i=crStk[--sp];cells.push(i);if(crSd[i]&&crS[i])seeded=1;
      for(let dy=-W;dy<=W;dy+=W)for(let dx=-1;dx<=1;dx++){const j=i+dy+dx;if(j<W||j>=N-W)continue;if(mat[j]===CRISTAL&&crLab[j]!==g){crLab[j]=g;crStk[sp++]=j;}}}
    if(seeded)continue;
    let best=cells[0],bc=-1; // base = célula com mais cristal em volta
    for(const i of cells){crS[i]=1;crL[i]=0;crR[i]=0;crSd[i]=0;const c=crBase(i);if(c>bc){bc=c;best=i;}}
    crSeed(best,best%W,(best/W)|0,Math.min(CR_MAX,CR_MIN+CR_PER*bc)|0);
  }
}
function crSeed(i,x,y,len){
  crSd[i]=1;crS[i]=1;crR[i]=0;crSL[i]=len;crD[i]=(rnd()*256)|0; // rotação aleatória
  for(let a=0;a<6;a++)crArm(i,x,y,crArmA(i,a),crArmL(i,a),0);
}
function crArm(i,x,y,d,len,k){crL[i]=0;crStep(i,x,y,d,len,k,x,y,0);} // começa na célula i (origem)
// avança 1 passo do braço: célula = origem + n·(cos,sin) arredondado; ocupa a próxima e engrossa ao redor
function crStep(i,x,y,d,L,k,ox,oy,n){
  if(L<=1)return;
  let nx,ny,m=n;
  do{m++;nx=Math.round(ox+CCOS[d]*m);ny=Math.round(oy+CSIN[d]*m);}while(nx===x&&ny===y);
  if(nx<2||ny<2||nx>=W-2||ny>=H-2)return;
  const j=ny*W+nx;
  if(mat[j]===CRISTAL){if(!crS[j]||crL[j]||crR[j]||crSd[j])return;} // próprio corpo (engrossamento) vira ponta; outra ponta/semente: para
  else{if(!crFree(j)||!sameTk(i,j))return;
    if(nx!==x&&ny!==y&&!crPass(ny*W+x)&&!crPass(y*W+nx))return; // não escorrega na diagonal entre dois sólidos
    crPut(j,i);}
  mv[j]=stamp;crL[j]=L-1;crR[j]=L-1;crD[j]=d;crK[j]=k;crN[j]=m;crOx[j]=ox;crOy[j]=oy;
  const h=Math.min(CR_HW[k],(L/7)|0); // afina até a ponta
  for(let r=1;r<=h;r++)for(let qy=-r;qy<=r;qy++)for(let qx=-r;qx<=r;qx++){ // anel a anel, de dentro p/ fora
    if(Math.max(qx<0?-qx:qx,qy<0?-qy:qy)!==r||qx*qx+qy*qy>h*h+h)continue;
    const q=j+qy*W+qx;if(!crFree(q)||!sameTk(i,q))continue;
    const sx=Math.sign(qx),sy=Math.sign(qy)*W; // só cresce colado a cristal, sem atravessar sólido
    if(mat[q-sx-sy]!==CRISTAL)continue;
    if(sx&&sy&&mat[q-sx]!==CRISTAL&&mat[q-sy]!==CRISTAL)continue;
    crPut(q,i);}
  if(k<2&&L>6&&L%CR_BR===0){const bl=(L*.5)|0; // galhos simétricos a ±60°
    crBranch(j,nx,ny,crBrA(j,1),bl,k+1);crBranch(j,nx,ny,crBrA(j,0),bl,k+1);}
}
function crBranch(j,x,y,d,len,k){crStep(j,x,y,d,len,k,x,y,0);} // galho parte da célula do tronco
// rebrota: célula da espinha cuja próxima célula sumiu volta a ser ponta com a força que tinha ali; idem galhos e braços da semente
function crNext(d,ox,oy,n,x,y){let nx,ny,m=n;do{m++;nx=Math.round(ox+CCOS[d]*m);ny=Math.round(oy+CSIN[d]*m);}while(nx===x&&ny===y);return ny*W+nx;}
const crOpen=j=>mat[j]!==CRISTAL||!(crR[j]||crL[j]||crSd[j]); // vazio ou só engrossamento
function crRegrow(i,x,y){
  if(crSd[i]){for(let a=0;a<6;a++){const d=crArmA(i,a);if(crOpen(crNext(d,x,y,0,x,y)))crArm(i,x,y,d,crArmL(i,a),0);}return;}
  const R=crR[i],d=crD[i],k=crK[i];
  if(crOpen(crNext(d,crOx[i],crOy[i],crN[i],x,y))){crStep(i,x,y,d,R,k,crOx[i],crOy[i],crN[i]);}
  const L=R+1;
  if(k<2&&L>6&&L%CR_BR===0){const bl=(L*.5)|0;
    for(const b of [crBrA(i,1),crBrA(i,0)])if(crOpen(crNext(b,x,y,0,x,y)))crBranch(i,x,y,b,bl,k+1);}
}
function crTip(i,x,y){const L=crL[i];crL[i]=0;crStep(i,x,y,crD[i],L,crK[i],crOx[i],crOy[i],crN[i]);}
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
  let any=0,nA=0,nB=0,crAny=0;
  for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){const i=y*W+x,m=mat[i];
    if(!FXM[m])continue; any=1;
    if(m===PORTA){portA[nA++]=i;continue;}
    if(m===PORTB){portB[nB++]=i;continue;}
    if(mv[i]===stamp)continue;
    if(m===CRISTAL){ // só pontas ativas (crL>0) e espinha/semente (rebrota) trabalham; pedaços novos/soltos: crLabel
      crAny=1;if(!crS[i])continue;
      if(crL[i]){if(rnd()<.35)crTip(i,x,y);}
      else if((crR[i]>1||crSd[i])&&rnd()<.02)crRegrow(i,x,y);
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
  if(crAny&&++crTick>=CR_TICK){crTick=0;crLabel();}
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
