'use strict';
// ================= telecinese =================
// Segurar com a ferramenta prende a matéria não fixa do pincel (sólidos soltos, pós, líquidos e gases — exceto o ar
// comum, que fica livre) e a PUXA em direção ao cursor: a cada varredura cada célula presa anda 1 célula (8 vizinhos)
// rumo ao cursor, das mais próximas para as mais distantes, com ruído → o conteúdo se junta no centro como uma bolha
// fluida, se deforma ao ser arrastado, contorna sólidos fixos e passa por frestas. Matéria solta no caminho é EMPURRADA
// em cadeia na direção do movimento (para o lado, para cima, ou escoando/se ajeitando para caber quando pressionada
// contra o chão/paredes), com resistência proporcional à massa/densidade deslocada e transferência de impulso.
// A borda do campo = fronteira entre células presas e livres.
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
const TK_SPD=5,TK_JIT=1.6,TK_THROW=1,TK_RAY=120,TK_BFS_MAX=480,TK_CMAX=48,TK_FORCE=250000;
let tkE=0,tkW=0,tkKt=0,tkVX=0,tkVY=0,tkGX=0,tkGY=0; // tkE: sobrepressão p/ o ar · tkW: kg TNT · tkKt: kt nuclear (pulso) · tkG: centroide
const tkL=new Int32Array(N),tkD=new Float32Array(N),tkO=new Uint32Array(N),tkCq=new Int32Array(AN),tkCs=new Uint8Array(AN);
const tkVis=new Uint32Array(N),tkPar=new Int32Array(N),tkCost=new Uint8Array(N),tkCh=new Int32Array(TK_BFS_MAX+4);
const tkBH=new Int32Array(TK_CMAX),tkBN=new Int32Array(TK_BFS_MAX),tkBC=new Int32Array(TK_BFS_MAX);
const tkFail=new Uint32Array(N),tkCandQ=new Int32Array(8),tkCandS=new Float32Array(8),tkDirC=new Uint8Array(4),tkOrd=new Uint8Array(4);
let tkVisS=1,tkFailS=1;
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
const TK_DX=[-1,1,0,0,-1,1,-1,1],TK_DY=[0,0,-1,1,-1,-1,1,1],TK_DL=[1,1,1,1,1.41421356,1.41421356,1.41421356,1.41421356];
function tkPass(c){const x=c%W,y=(c/W)|0;return x>=1&&x<=W-2&&y>=1&&y<=H-2&&!tkM[c]&&kind[mat[c]]!==FIX&&!bod[c];}
function tkKick(i,vx,vy){
  const k=kind[mat[i]]; if(k===GAS||k===FIX||bod[i]) return;
  const imp=Math.min(1,1500/(1500+densOf(i)))*.75;
  let nx=pvx[i]+vx*imp,ny=pvy[i]+vy*imp;
  if(k===LIQ){nx+=(rnd()-.5)*.25;ny-=.15*Math.abs(vx*imp);}
  const v=Math.hypot(nx,ny); if(v>FLY_MAX){nx*=FLY_MAX/v;ny*=FLY_MAX/v;}
  pvx[i]=nx;pvy[i]=ny;flyOn=true;
}
// empurra a matéria em q na direção (dx,dy) a partir da célula presa p:
//  1 = caminho aberto (empurrado com sucesso) · -1 = resistiu por massa/densidade · 0 = bloqueado (sem espaço)
function tkPush(p,q,dx,dy,vxStep,vyStep,doKick){
  const mq=mat[q],kq=kind[mq];
  if(mq===AR) return 1;
  if(kq===GAS){ // gás visível (fumaça, vapor, fogo, hélio): empurra p/ ar à frente se houver espaço
    const n1=q+dx+dy*W;
    if(tkPass(n1)&&mat[n1]===AR&&!(dx&&dy&&!tkPass(q+dx)&&!tkPass(q+dy*W))){tkSwapT(q,n1);return 1;}
    const flip=rnd()<.5;
    let s1,s2;
    if(dx&&dy){s1=q+dx;s2=q+dy*W;}
    else if(dx){s1=q+dx-W;s2=q+dx+W;}
    else{s1=q-1+dy*W;s2=q+1+dy*W;}
    const a=flip?s1:s2,b=flip?s2:s1;
    if(tkPass(a)&&mat[a]===AR){tkSwapT(q,a);return 1;}
    if(tkPass(b)&&mat[b]===AR){tkSwapT(q,b);return 1;}
    return 1;
  }
  const force=TK_FORCE+densOf(p)*3;
  // via rápida: raio reto na direção do empurrão até encontrar gás
  let cx=q%W,cy=(q/W)|0,c=q,rLen=0,rHit=-1,rMass=0;
  const step=dx+dy*W;
  for(let r=0;r<TK_RAY;r++){
    tkCh[rLen++]=c; rMass+=densOf(c);
    const nx=cx+dx,ny=cy+dy;
    if(nx<1||nx>W-2||ny<1||ny>H-2) break;
    if(dx&&dy&&!tkPass(c+dx)&&!tkPass(c+dy*W)) break;
    const nc=c+step;
    if(!tkPass(nc)) break;
    if(kind[mat[nc]]===GAS){tkCh[rLen++]=nc;rHit=nc;break;}
    cx=nx;cy=ny;c=nc;
  }
  if(rHit>=0){
    if(rMass>0&&rnd()>force/(force+rMass*.5)) return -1;
    for(let j=rLen-1;j>0;j--) tkSwapT(tkCh[j],tkCh[j-1]);
    if(doKick) tkKick(tkCh[rLen-1],vxStep,vyStep);
    return 1;
  }
  if(tkFail[q]===tkFailS) return 0;
  // busca direcional 4-conexa (Dial): prefere frente → lados (ajeita p/ caber) → contorna p/ superfície
  tkVisS=(tkVisS+1)>>>0; if(!tkVisS){tkVis.fill(0);tkVisS=1;}
  tkBH.fill(-1);
  const dl=dx&&dy?1.41421356:1,ux=dx/dl,uy=dy/dl;
  for(let d=0;d<4;d++){
    const dot=TK_DX[d]*ux+TK_DY[d]*uy;
    tkDirC[d]=dot>.5?1:dot>-.2?2:4;
  }
  const fx=rnd()<.5,fy=rnd()<.5;
  tkOrd[0]=fx?0:1;tkOrd[1]=fx?1:0;tkOrd[2]=fy?2:3;tkOrd[3]=fy?3:2;
  tkVis[q]=tkVisS;tkCost[q]=0;tkPar[q]=-1;
  tkBC[0]=q;tkBN[0]=-1;tkBH[0]=0;let bn=1;
  let bestGas=-1,bestLiq=-1;const qIsLiq=kq===LIQ;
  for(let b=0;b<TK_CMAX&&bestGas<0;b++){
    while(tkBH[b]>=0){
      const idx=tkBH[b];tkBH[b]=tkBN[idx];const u=tkBC[idx];
      if(b>tkCost[u]) continue;
      const ku=kind[mat[u]];
      if(ku===GAS){bestGas=u;break;}
      if(!qIsLiq&&bestLiq<0&&ku===LIQ) bestLiq=u;
      const ux0=u%W,uy0=(u/W)|0;
      for(let oi=0;oi<4;oi++){
        const d=tkOrd[oi],nx=ux0+TK_DX[d],ny=uy0+TK_DY[d];
        if(nx<1||nx>W-2||ny<1||ny>H-2) continue;
        const n=u+TK_NB[d];
        if(tkM[n]||kind[mat[n]]===FIX||bod[n]) continue;
        const nc=b+tkDirC[d];
        if(nc>=TK_CMAX) continue;
        if(tkVis[n]===tkVisS&&nc>=tkCost[n]) continue;
        if(bn>=TK_BFS_MAX) continue;
        tkVis[n]=tkVisS;tkCost[n]=nc;tkPar[n]=u;
        tkBC[bn]=n;tkBN[bn]=tkBH[nc];tkBH[nc]=bn++;
      }
    }
  }
  const target=bestGas>=0?bestGas:bestLiq;
  if(target<0){
    if(qIsLiq) return rnd()<mobOf(q,mq)*.45?1:-1; // líquido profundo/confinado: circula em volta do campo com arrasto
    if(bn<TK_BFS_MAX){for(let j=0;j<bn;j++)tkFail[tkBC[j]]=tkFailS;} else tkFail[q]=tkFailS;
    return 0; // sólido/pó sem espaço de fuga: bloqueado (não teleporta para trás)
  }
  let len=0,mass=0;
  for(let u=target;u!==-1;u=tkPar[u]){tkCh[len++]=u;if(u!==target)mass+=densOf(u);}
  if(mass>0&&rnd()>force/(force+mass*.5)) return -1;
  for(let j=0;j<len-1;j++) tkSwapT(tkCh[j],tkCh[j+1]);
  if(doKick&&bestGas>=0) tkKick(tkCh[0],vxStep,vyStep);
  return 1;
}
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
// vizinho livre (não preso, não fixo) que mais a aproxima do cursor (com ruído), empurrando matéria no caminho. Chamado por quadro (também pausado).
function tkPull(cx,cy){
  if(!tkN) return;
  const X=Math.max(1,Math.min(W-2,cx))+.5,Y=Math.max(1,Math.min(H-2,cy))+.5,gx0=tkGX,gy0=tkGY;
  const sp=Math.max(.5,steps),vxStep=tkVX/sp,vyStep=tkVY/sp;
  const vMag=Math.hypot(vxStep,vyStep),doKick=!paused&&vMag>.6,doAir=!paused&&airOn&&Math.hypot(tkVX,tkVY)>.25;
  for(let s=0;s<TK_SPD;s++){
    tkFailS=(tkFailS+1)>>>0; if(!tkFailS){tkFail.fill(0);tkFailS=1;}
    for(let k=0;k<tkN;k++){const i=tkL[k],dx=i%W+.5-X,dy=((i/W)|0)+.5-Y;tkD[k]=dx*dx+dy*dy;tkO[k]=k;}
    const ord=tkO.subarray(0,tkN);ord.sort((a,b)=>tkD[a]-tkD[b]);
    let moved=0;
    for(let o=0;o<tkN;o++){const k=ord[o],p=tkL[k],d0=tkD[k];
      if(d0<.6) continue;
      const px=p%W,py=(p/W)|0;
      let nc=0;
      for(let n=0;n<8;n++){const q=p+TK_NB[n],qx=q%W,qy=(q/W)|0;
        if(qx<1||qx>W-2||qy<1||qy>H-2||tkM[q]||kind[mat[q]]===FIX) continue;
        if(n>=4&&kind[mat[p+(n&1?1:-1)]]===FIX&&kind[mat[p+(n<6?-W:W)]]===FIX) continue; // não corta quina entre fixos
        const dx=qx+.5-X,dy=qy+.5-Y,sc=dx*dx+dy*dy+rnd()*TK_JIT;
        if(sc>=d0-.5) continue;
        if(bod[q]){ // empurra peça rígida (mech.js) com impulso proporcional à massa
          if(s===0&&!paused){const b=BY.get(bod[q]);
            if(b){const ddx=qx-px,ddy=qy-py,l=ddx&&ddy?1.41421356:1,ux=ddx/l,uy=ddy/l;
              const v=Math.min(4,Math.hypot(tkVX,tkVY)+.8),J=Math.max(500,densOf(p))*VOL*v*1.5,jx=J*ux,jy=J*uy;
              b.vx+=jx/b.m;b.vy+=jy/b.m;b.w+=(((qx+.5)*DX-b.X)*jy-((qy+.5)*DX-b.Y)*jx)/b.I;}}
          continue;
        }
        tkCandQ[nc]=q;tkCandS[nc]=sc;nc++;
      }
      let triedSolid=false;
      while(nc>0){
        let bi=0;for(let j=1;j<nc;j++)if(tkCandS[j]<tkCandS[bi])bi=j;
        const q=tkCandQ[bi],qx=q%W,qy=(q/W)|0,ddx=qx-px,ddy=qy-py;
        const wasGas=kind[mat[q]]===GAS;
        if(!wasGas&&triedSolid){nc--;tkCandQ[bi]=tkCandQ[nc];tkCandS[bi]=tkCandS[nc];continue;}
        const res=tkPush(p,q,ddx,ddy,vxStep,vyStep,doKick);
        if(res===1){
          tkSwapT(p,q);tkL[k]=q;pvx[q]=0;pvy[q]=0;moved++;
          if(doAir&&s===0&&wasGas){ // esteira no ar ao arrastar o campo
            const wx=(qx+ddx)>>1,wy=(qy+ddy)>>1;
            if(wx>=0&&wx<AW&&wy>=0&&wy<AH){const c=wy*AW+wx;
              if(!aBlk[c]){const ax=avx[c]+vxStep*.06,ay=avy[c]+vyStep*.06;
                aCalm[BL[(c/AW|0)*AC*W+c%AW*AC]]=0;avx[c]=ax>.5?.5:ax<-.5?-.5:ax;avy[c]=ay>.5?.5:ay<-.5?-.5:ay;}}
          }
          break;
        }
        if(res===-1) break; // resistiu por peso: continua pressionando em vez de escapar pelo lado
        if(!wasGas) triedSolid=true;
        nc--;tkCandQ[bi]=tkCandQ[nc];tkCandS[bi]=tkCandS[nc]; // bloqueado: tenta próximo vizinho livre (contorna)
      }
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
    if(k===GAS){if(airOn){const e=P[i]-PATM;if(e>0)aInj[c]+=e*.25;if(fly){aCalm[BL[i]]=0;avx[c]=vx/AC;avy[c]=vy/AC;}}} // gás pressurizado se expande e mantém o embalo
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
