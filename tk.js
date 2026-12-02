'use strict';
// ================= telecinese =================
// Segurar com a ferramenta prende a matéria não fixa do pincel (sólidos soltos, pós, líquidos e gases — exceto o ar
// comum, que fica livre) e a PUXA em direção ao cursor: a cada varredura cada célula presa anda 1 célula (8 vizinhos)
// rumo ao cursor, das mais próximas para as mais distantes, com ruído → o conteúdo se junta no centro como uma bolha
// fluida, se deforma ao ser arrastado, contorna sólidos fixos e passa por frestas. O que está no caminho (não fixo)
// troca de lugar com a célula presa (fica para trás). A borda do campo = fronteira entre células presas e livres.
// Dentro do campo:
//  • nada decai: temperatura (só vaza pela borda), carga e ionização (borda isola), atividade induzida/contaminação
//    e compressão (rad.js); gravidade age só por dentro (líquido assenta sob a areia etc.);
//  • reações seguem (fogo, fases, fissão, explosões), mas a energia fica contida: a borda é parede para matéria,
//    frente de choque, chama, corrente, ar e pressão (campo = região selada com pressão própria); produtos
//    (fogo, fumaça, vapor) continuam presos;
//  • energia não sai à distância: γ/β e nêutrons param na borda; só interage por toque na borda (condução de calor
//    normal entre células encostadas — ar comum não conta, α das células vizinhas, O₂ do ar encostado alimenta a combustão);
//  • campos elétrico e magnético não atravessam: carga presa some do solver elétrico (não gera campo fora, congelada),
//    sem condução/ruptura/força qE dentro; ferro preso não magnetiza nem sente ∇|B|.
// Ao soltar: o conteúdo volta ao mundo com o embalo do arrasto; a energia guardada é liberada a partir do centro:
// rendimento das explosões (onda de Mills: quebra, arremessa, incendeia), pulso térmico/radiação de detonação nuclear,
// sobrepressão (explosões, vaporização, gás preso) no campo de ar; o calor do conteúdo não esfria enquanto preso.
// ⚠️ Assumido: puxão de até TK_SPD células/quadro; ruído TK_JIT (fluidez).
const TK_SPD=5,TK_JIT=1.6,TK_THROW=1;
let tkE=0,tkW=0,tkKt=0,tkVX=0,tkVY=0,tkGX=0,tkGY=0; // tkE: sobrepressão p/ o ar · tkW: kg TNT · tkKt: kt nuclear (pulso) · tkG: centroide
const tkL=new Int32Array(N),tkD=new Float32Array(N),tkO=new Uint32Array(N),tkCq=new Int32Array(AN),tkCs=new Uint8Array(AN);
// condução pela borda: só toque com matéria — ar comum encostado não troca calor com o campo
const tkHF=(i,j)=>mat[i]===AR||mat[j]===AR?0:1;
// rastreio de onde foi parar o conteúdo de cada célula num puxão (nêutrons em voo acompanham a matéria)
const tkId=new Int32Array(N).map((_,i)=>i),tkPos=new Int32Array(N),tkTch=new Uint8Array(N),tkTl=new Int32Array(2*N);let tkTn=0;
function tkSwapT(i,j){tkSwap(i,j);const t=tkId[i];tkId[i]=tkId[j];tkId[j]=t;
  if(!tkTch[i]){tkTch[i]=1;tkTl[tkTn++]=i;} if(!tkTch[j]){tkTch[j]=1;tkTl[tkTn++]=j;}}
// move cada nêutron que estava numa célula trocada para onde o conteúdo dela foi; zera o rastreio
function tkCarryN(){
  if(!tkTn) return;
  for(let k=0;k<tkTn;k++){const i=tkTl[k];tkPos[tkId[i]]=i;}
  for(let n=0;n<nCnt;n++){const x=nX[n]|0,y=nY[n]|0,c=y*W+x;if(!tkTch[c])continue;
    const d=tkPos[c];nX[n]+=d%W-x;nY[n]+=((d/W)|0)-y;}
  for(let k=0;k<tkTn;k++){const i=tkTl[k];tkId[i]=i;tkTch[i]=0;}
  tkTn=0;
}
const TK_NB=[-1,1,-W,W,-W-1,-W+1,W-1,W+1];
// esconde a carga presa do solver elétrico (campo dela não sai do campo) e devolve intacta depois
const tkQ=new Float64Array(N);let tkQn=0;const tkQi=new Int32Array(N);
function tkHide(){tkQn=0;for(let k=0;k<tkN;k++){const i=tkL[k],q=chg[i];if(q!==0){tkQi[tkQn]=i;tkQ[tkQn++]=q;chg[i]=0;}}}
function tkShow(){for(let k=0;k<tkQn;k++)chg[tkQi[k]]=tkQ[k];tkQn=0;}
function tkClear(){for(let k=0;k<tkN;k++)tkM[tkL[k]]=0;tkN=0;tkE=0;tkW=0;tkKt=0;}
function tkCentroid(){let sx=0,sy=0;for(let k=0;k<tkN;k++){const i=tkL[k];sx+=i%W;sy+=(i/W)|0;}tkGX=sx/tkN;tkGY=sy/tkN;}
function tkGrab(cx,cy){
  tkClear();
  const r=brush,r2=r*r+r*.8;
  for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
    if(!brushSq&&dx*dx+dy*dy>r2) continue;
    const x=cx+dx,y=cy+dy; if(x<1||x>W-2||y<1||y>H-2) continue;
    const i=y*W+x,m=mat[i]; if(m===AR||kind[m]===FIX||bod[i]) continue; // peça rígida: só se move inteira (mech.js)
    tkM[i]=1;tkL[tkN++]=i;pvx[i]=0;pvy[i]=0;
  }
  tkVX=0;tkVY=0;if(tkN)tkCentroid();
}
// troca que leva junto a marca do campo e a pressão (região selada do campo mantém P entre passos)
function tkSwap(i,j){swapRaw(i,j);let t=tkM[i];tkM[i]=tkM[j];tkM[j]=t;const f=P[i];P[i]=P[j];P[j]=f;}
// puxa o conteúdo para o cursor (cx,cy): varreduras das células presas por distância crescente; cada uma vai para o
// vizinho livre (não preso, não fixo) que mais a aproxima do cursor (com ruído). Chamado por quadro (também pausado).
function tkPull(cx,cy){
  if(!tkN) return;
  const X=Math.max(1,Math.min(W-2,cx))+.5,Y=Math.max(1,Math.min(H-2,cy))+.5,gx0=tkGX,gy0=tkGY;
  for(let s=0;s<TK_SPD;s++){
    for(let k=0;k<tkN;k++){const i=tkL[k],dx=i%W+.5-X,dy=((i/W)|0)+.5-Y;tkD[k]=dx*dx+dy*dy;tkO[k]=k;}
    const ord=tkO.subarray(0,tkN);ord.sort((a,b)=>tkD[a]-tkD[b]);
    let moved=0;
    for(let o=0;o<tkN;o++){const k=ord[o],p=tkL[k],d0=tkD[k];
      if(d0<.6) continue;
      let best=-1,bs=d0-.5;
      for(let n=0;n<8;n++){const q=p+TK_NB[n],qx=q%W,qy=(q/W)|0;
        if(qx<1||qx>W-2||qy<1||qy>H-2||tkM[q]||kind[mat[q]]===FIX||bod[q]) continue;
        if(n>=4&&kind[mat[p+(n&1?1:-1)]]===FIX&&kind[mat[p+(n<6?-W:W)]]===FIX) continue; // não corta quina entre fixos
        const dx=qx+.5-X,dy=qy+.5-Y,sc=dx*dx+dy*dy+rnd()*TK_JIT;
        if(sc<bs){bs=sc;best=q;}}
      if(best>=0){tkSwapT(p,best);tkL[k]=best;pvx[best]=0;pvy[best]=0;moved++;}
    }
    if(!moved) break;
  }
  tkCarryN();
  tkCentroid();
  tkVX+=(tkGX-gx0-tkVX)*.6;tkVY+=(tkGY-gy0-tkVY)*.6; // velocidade do centroide (células/quadro), suavizada
}
// solta: conteúdo livre, embalo do arrasto, energia guardada → ar
function tkRelease(){
  if(!tkN) return;
  const sp=Math.max(.5,steps);let vx=tkVX/sp*TK_THROW,vy=tkVY/sp*TK_THROW;
  const v=Math.hypot(vx,vy);if(v>FLY_MAX){vx*=FLY_MAX/v;vy*=FLY_MAX/v;}
  const fly=v>.08;let nc=0;
  tkCentroid(); // centro da energia guardada: célula presa mais próxima do centroide
  const gx=tkGX,gy=tkGY;let cc=-1,bd=1e9;
  for(let q=0;q<tkN;q++){const i=tkL[q];
    tkM[i]=0;
    {const dx=i%W-gx,dy=((i/W)|0)-gy,d=dx*dx+dy*dy;if(d<bd){bd=d;cc=i;}}
    const c=AF[i],k=kind[mat[i]];
    if(!tkCs[c]){tkCs[c]=1;tkCq[nc++]=c;}
    if(k===GAS){if(airOn){const e=P[i]-PATM;if(e>0)aInj[c]+=e*.25;if(fly){avx[c]=vx/AC;avy[c]=vy/AC;}}} // gás pressurizado se expande e mantém o embalo
    else if(fly&&k!==FIX){pvx[i]=vx;pvy[i]=vy;flyOn=true;}
  }
  if(airOn&&tkE>0&&nc){const e=tkE/nc;for(let k=0;k<nc;k++)aInj[tkCq[k]]+=e;}
  for(let k=0;k<nc;k++)tkCs[tkCq[k]]=0;
  tkN=0;tkE=0;
  // explosões/detonações guardadas: onda de choque (Mills) e pulso térmico nuclear refeitos a partir do centro
  if(cc>=0&&tkW>0)detonate(cc,tkW);
  if(cc>=0&&tkKt>0){nukePulse(cc,tkKt,0);flash=8;}
  tkW=0;tkKt=0;
}
// sobreposição: véu violeta nas células presas + contorno pulsante
function drawTK(oc,sx,sy,dpr,fn){
  if(!tkN) return;
  const pu=.55+.25*Math.sin(fn*.15);
  oc.fillStyle='rgba(178,128,255,.2)';oc.beginPath();
  for(let y=1;y<H-1;y++){const row=y*W;for(let x=1;x<W-1;x++)if(tkM[row+x])oc.rect(x*sx,y*sy,sx,sy);}
  oc.fill();
  oc.beginPath();
  for(let y=1;y<H-1;y++){const row=y*W;for(let x=1;x<W-1;x++){const i=row+x;if(!tkM[i])continue;
    const X=x*sx,Y=y*sy;
    if(!tkM[i-W]){oc.moveTo(X,Y);oc.lineTo(X+sx,Y);}
    if(!tkM[i+W]){oc.moveTo(X,Y+sy);oc.lineTo(X+sx,Y+sy);}
    if(!tkM[i-1]){oc.moveTo(X,Y);oc.lineTo(X,Y+sy);}
    if(!tkM[i+1]){oc.moveTo(X+sx,Y);oc.lineTo(X+sx,Y+sy);}}}
  oc.lineCap='round';
  oc.strokeStyle='rgba(178,128,255,'+(pu*.35).toFixed(3)+')';oc.lineWidth=4*dpr;oc.stroke();
  oc.strokeStyle='rgba(226,204,255,'+pu.toFixed(3)+')';oc.lineWidth=1.3*dpr;oc.stroke();
  oc.lineCap='butt';
}
