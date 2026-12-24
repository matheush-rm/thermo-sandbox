'use strict';
// ================= ar dinâmico =================
// Euler compressível linearizado numa grade grossa (AC×AC células), escalonada (velocidade nas faces):
//   ∂p'/∂t = −γ·P₀·∇·u + fontes      ∂u/∂t = −∇p'/ρ − (u·∇)u + g·(ρ−ρ₀)/ρ
// p' = sobrepressão dinâmica (Pa) somada à pressão hidrostática/selada de pressureStep.
// Fontes: aquecimento a volume constante (p·ΔT/T), vaporização (expansão do vapor) e explosões.
// Acoplamentos: compressão/expansão adiabática T·(p₂/p₁)^((γ−1)/γ); arrasto em gases, líquidos e pós.
// ⚠️ Assumido: velocidade do som reduzida (C_AIR células grossas/passo) para caber na escala de tempo do jogo.
const AC=2,AW=W/AC,AH=H/AC,AN=AW*AH,C_AIR=.3,KP=1.4*PATM,KV=C_AIR*C_AIR/KP,RHO_AIR=PATM*.029/(RG*293.15);
const AP_MAX=20*PATM,AP_MIN=-.9*PATM,THERM=.15,VAP_SRC=.25*PATM/(AC*AC),BUOY=.003,BLAST_KG=.6*PATM,PGK=.016; // PGK: empurrão −∇p/ρ em grãos/líquidos (células finas/passo por Pa/célula grossa·kg/m³)
const GX_AIR=.4/1.4,AF=new (AN>65536?Uint32Array:Uint16Array)(N); /* célula → célula do ar; 16 bits só até 512² */ for(let i=0;i<N;i++) AF[i]=(((i/W)|0)>>1)*AW+((i%W)>>1);
const ap=new Float32Array(AN),avx=new Float32Array(AN),avy=new Float32Array(AN),tvx=new Float32Array(AN),tvy=new Float32Array(AN),
  aInj=new Float32Array(AN),aQ=new Float32Array(AN),aRho=new Float32Array(AN),aKv=new Float32Array(AN),aCmp=new Float32Array(AN),
  ucx=new Float32Array(AN),ucy=new Float32Array(AN),agx=new Float32Array(AN),agy=new Float32Array(AN),apS=new Float32Array(AN),aBg=new Float32Array(AN);
const aBlk=new Uint8Array(AN),aGas=new Uint8Array(AN),aDen=new Uint8Array(AN),aAct=new Uint8Array(AN);
let airOn=true,blastOn=true,apMax=0,avMax=0;
// arrasto por material: gás segue o ar; pós/líquidos/blocos com acoplamento ~1/√ρ e limiar
const cplA=new Float32Array(NM),thrA=new Float32Array(NM),pgA=new Float32Array(NM);
for(let m=0;m<NM;m++){const k=kind[m],r=Math.max(1,rho0[m]);pgA[m]=k===GAS||k===FIX?0:PGK/r;
  if(k===GAS){cplA[m]=1;thrA[m]=0;}
  else if(k===POW){cplA[m]=Math.min(1,50/Math.sqrt(r));thrA[m]=.05;}
  else if(k===LIQ){cplA[m]=Math.min(1,40/Math.sqrt(r));thrA[m]=.08;}
  else if(k===MOV){cplA[m]=Math.min(1,20/Math.sqrt(r));thrA[m]=.15;}}

// níveis de potencial (φ = Σ −GM/r − g·y): células grossas ordenadas por φ, agrupadas de ABIN em ABIN
const ABIN=50,NLEV=Math.ceil(AN/ABIN),aLev=new Uint16Array(AN),lvS=new Float64Array(NLEV),lvN=new Uint16Array(NLEV);let lvKey='';
function airLevels(){const key=gVer+'|'+gm;if(key===lvKey)return;lvKey=key;
  const ph=new Float64Array(AN),ord=Array.from({length:AN},(_,c)=>c);
  for(let c=0;c<AN;c++){const x=(c%AW)*AC+1,y=((c/AW)|0)*AC+1;ph[c]=gPhi[y*W+x]-gm*G0*y*DX;}
  ord.sort((p,q)=>ph[p]-ph[q]); // estável: empates (g uniforme) ficam em ordem de linha
  for(let r=0;r<AN;r++)aLev[ord[r]]=(r/ABIN)|0;}
function airReset(){aCalm.fill(0);blkAir.fill(0);ap.fill(0);avx.fill(0);avy.fill(0);aInj.fill(0);apS.fill(0);apMax=0;avMax=0;}
// sobrepressão vista por uma célula fina; perto de parede usa a célula grossa do lado do gás (d = direção para fora)
function apAt(j,d){let c=AF[j];if(aBlk[c]){const n=j+d;if(n>=0&&n<N&&!aBlk[AF[n]])c=AF[n];}return ap[c];}
function bil(a,fx,fy){
  if(fx<0)fx=0;else if(fx>AW-1.001)fx=AW-1.001; if(fy<0)fy=0;else if(fy>AH-1.001)fy=AH-1.001;
  const x0=fx|0,y0=fy|0,tx=fx-x0,ty=fy-y0,c=y0*AW+x0;
  return (a[c]*(1-tx)+a[c+1]*tx)*(1-ty)+(a[c+AW]*(1-tx)+a[c+AW+1]*tx)*ty;
}
// Blocos (sim.js: BL; 16×16 células = 8×8 da grade do ar):
//  aHld: ar uniforme (blkQ) já agregado antes → reaproveita densidade/máscaras
//  aSlp: ar parado (|u|, |p| e desvio de densidade desprezíveis nele e nos 8 vizinhos) → fica congelado; revisto a cada A_WAKE passos
const aHld=new Uint8Array(BN),aCalm=new Uint8Array(BN),aSlp=new Uint8Array(BN),aBAct=new Uint8Array(BN),aSig=new Float64Array(BN);
const A_UCALM=1e-3,A_PCALM=30,A_RCALM=.005,A_WAKE=32;let aTick=0;
const aBlkOf=(cx,cy)=>(cy>>BSH-1)*BW+(cx>>BSH-1);
// (1+e)^k − 1; série de 4ª ordem perto de 0 (erro < 1e-11 para |e| < .01), Math.pow fora
function pow1(e,k){return e<.01&&e>-.01?k*e*(1+(k-1)*.5*e*(1+(k-2)/3*e*(1+(k-3)*.25*e))):Math.pow(1+e,k)-1;}
// núcleos paralelos (par.js) por linha da grade do ar; PARG: teto de velocidade, empuxo, há massas, tampa
const K_AGG=parKernel((lo,hi)=>{
  for(let cy=lo;cy<hi;cy++)for(let cx=0;cx<AW;cx++){if((cx&7)===0&&aHld[aBlkOf(cx,cy)]){cx+=7;continue;}const c=cy*AW+cx;aBlk[c]=0;aGas[c]=0;aDen[c]=0;aRho[c]=0;}
  for(let y=lo*AC;y<hi*AC;y++)for(let x=0;x<W;x++){const i=y*W+x;
    if((x&BSZ-1)===0&&aHld[BL[i]]){x+=BSZ-1;continue;}
    const m=mat[i],k=kind[m],c=AF[i];
    if(k===FIX||tkM[i]||bod[i]){aBlk[c]=1;continue;} // campo da telecinese e peças rígidas (mech.js): obstáculo para o ar
    if(k===GAS){aGas[c]++;aRho[c]+=gd[i];const t0=tOld[i];if(t0>1){let r=(T[i]-t0)/t0;if(r>3)r=3;else if(r<-.5)r=-.5;aQ[c]+=r;}}
    else aDen[c]++;
  }
  const qs=PATM*THERM/(AC*AC);
  for(let cy=lo,c=lo*AW;cy<hi;cy++)for(let cx=0,ab=0;cx<AW;cx++,c++){
    if((cx&7)===0)ab=aBlkOf(cx,cy);
    if(aHld[ab]&&aInj[c]===0)continue; // uniforme e sem fonte: densidade e pressão já valem
    const g=aGas[c],rho=aHld[ab]?aRho[c]:g?aRho[c]/g:RHO_AIR; aRho[c]=rho;
    if(aInj[c]!==0)aCalm[ab]=0;
    let kv=RHO_AIR/rho; kv=kv>4?4:kv<.25?.25:kv; aKv[c]=KV*kv;
    if(aBlk[c]){aInj[c]=0;continue;}
    let p=ap[c]+aInj[c]+qs*aQ[c]; aInj[c]=0;
    ap[c]=p>AP_MAX?AP_MAX:p<AP_MIN?AP_MIN:p;
  }
});
const K_MOM=parKernel((lo,hi)=>{const AV_MAX=PARG[0],gb=PARG[1],gAny=PARG[2]!==0;
  // 2) momento: gradiente de pressão + empuxo; arrasto de líquidos/pós na célula
  for(let cy=lo;cy<hi;cy++){const row=cy*AW;
    for(let cx=0;cx<AW;cx++){if((cx&7)===0&&aSlp[aBlkOf(cx,cy)]){cx+=7;continue;}const c=row+cx;
      if(aBlk[c]){avx[c]=0;avy[c]=0;continue;}
      const dr=1-.05*aDen[c];
      if(cx<AW-1&&!aBlk[c+1]){let u=avx[c]*dr*.998-(ap[c+1]-ap[c])*.5*(aKv[c]+aKv[c+1]);
        if(gAny&&aGas[c]&&aGas[c+1]){const rf=.5*(aRho[c]+aRho[c+1]);let b=(rf-.5*(aBg[c]+aBg[c+1]))/rf;b=b>1?1:b<-4?-4:b;u+=BUOY*.5*(gCx[c]+gCx[c+1])*b;} // empuxo na direção de g local (grav.js)
        avx[c]=u>AV_MAX?AV_MAX:u<-AV_MAX?-AV_MAX:u;} else avx[c]=0;
      if(cy<AH-1&&!aBlk[c+AW]){const n=c+AW;let v=avy[c]*dr*.998-(ap[n]-ap[c])*.5*(aKv[c]+aKv[n]);
        if((gb>0||gAny)&&aGas[c]&&aGas[n]){const rf=.5*(aRho[c]+aRho[n]);let b=(rf-.5*(aBg[c]+aBg[n]))/rf;b=b>1?1:b<-4?-4:b;v+=(gb+BUOY*.5*(gCy[c]+gCy[n]))*b;}
        avy[c]=v>AV_MAX?AV_MAX:v<-AV_MAX?-AV_MAX:v;} else avy[c]=0;
    }}
});
const K_ADV=parKernel((lo,hi)=>{
  // 3) advecção semi-lagrangiana da velocidade (termo (u·∇)u: vórtices e jatos se transportam)
  // deslocamento limitado a ½ célula: com |u|>½ o ponto de partida cai quase todo na face vizinha; num modo xadrez
  // (sinais alternados) a interpolação invertia o sinal (0,4·u − 0,6·u) → saída virava entrada e a célula se comprimia
  // sozinha até AP_MAX (pontos de ~17 atm presos após explosões)
  for(let cy=lo;cy<hi;cy++){const row=cy*AW;
    for(let cx=0;cx<AW;cx++){if((cx&7)===0&&aSlp[aBlkOf(cx,cy)]){cx+=7;continue;}const c=row+cx;
      let u=avx[c];
      if(u!==0){const v=.25*(avy[c]+(cx<AW-1?avy[c+1]:0)+(cy>0?avy[c-AW]+(cx<AW-1?avy[c-AW+1]:0):0));
        tvx[c]=(u<1e-3&&u>-1e-3&&v<1e-3&&v>-1e-3)?u:bil(avx,cx-(u>.5?.5:u<-.5?-.5:u),cy-(v>.5?.5:v<-.5?-.5:v));} else tvx[c]=0;
      const v=avy[c];
      if(v!==0){const u2=.25*(avx[c]+(cx>0?avx[c-1]:0)+(cy<AH-1?avx[c+AW]+(cx>0?avx[c+AW-1]:0):0));
        tvy[c]=(v<1e-3&&v>-1e-3&&u2<1e-3&&u2>-1e-3)?v:bil(avy,cx-(u2>.5?.5:u2<-.5?-.5:u2),cy-(v>.5?.5:v<-.5?-.5:v));} else tvy[c]=0;
    }}
});
const K_CPY=parKernel((lo,hi)=>{
  for(let cy=lo;cy<hi;cy++)for(let cx=0;cx<AW;cx++){if((cx&7)===0&&aSlp[aBlkOf(cx,cy)]){cx+=7;continue;}const c=cy*AW+cx;avx[c]=aBlk[c]?0:tvx[c];avy[c]=aBlk[c]?0:tvy[c];}
});
const K_DIV=parKernel((lo,hi)=>{
  // 4) continuidade: p' −= γP₀·∇·u (compressão isentrópica); viscosidade artificial leve
  for(let cy=lo;cy<hi;cy++){const row=cy*AW;
    for(let cx=0;cx<AW;cx++){if((cx&7)===0&&aSlp[aBlkOf(cx,cy)]){cx+=7;continue;}const c=row+cx;
      if(aBlk[c]){aCmp[c]=0;continue;}
      const div=avx[c]-(cx>0?avx[c-1]:0)+avy[c]-(cy>0?avy[c-AW]:0);
      const p0=ap[c];let p=p0*.998-KP*div;
      p=p>AP_MAX?AP_MAX:p<AP_MIN?AP_MIN:p; apS[c]=p;
      aQ[c]=p0; // pressão antes da divergência (já com fontes isocóricas)
    }}
});
const K_PRS=parKernel((lo,hi,ci)=>{
  const open=PARG[3]===0;let pm=0;
  for(let cy=lo;cy<hi;cy++){const row=cy*AW;
    for(let cx=0;cx<AW;cx++){if((cx&7)===0&&aSlp[aBlkOf(cx,cy)]){cx+=7;continue;}const c=row+cx;
      if(aBlk[c]) continue;
      if(open&&cy===0){ap[c]=0;aCmp[c]=pow1(-aQ[c]/(PATM+aQ[c]),GX_AIR);continue;} // topo aberto: reservatório atmosférico
      let s=0,n=0;
      if(cx>0&&!aBlk[c-1]){s+=apS[c-1];n++;} if(cx<AW-1&&!aBlk[c+1]){s+=apS[c+1];n++;}
      if(cy>0&&!aBlk[c-AW]){s+=apS[c-AW];n++;} if(cy<AH-1&&!aBlk[c+AW]){s+=apS[c+AW];n++;}
      const p=n?apS[c]+.04*(s/n-apS[c]):apS[c]; ap[c]=p;
      // fator adiabático EXATO a partir da pressão final armazenada: o produto telescopa (ciclo fechado volta à mesma T);
      // aproximação linear 1+γ'r deixava +γ'r² por ciclo → bomba de calor numérica sob vento/ciclone
      aCmp[c]=pow1((p-aQ[c])/(PATM+aQ[c]),GX_AIR);
      const a=p<0?-p:p; if(a>pm)pm=a;
    }}
  PRES[ci*8]=pm;
});
const K_BLK=parKernel((lo,hi)=>{
  // células bloqueadas herdam a média dos vizinhos livres (leituras perto de paredes)
  for(let c=lo*AW;c<hi*AW;c++){if(!aBlk[c])continue;const cx=c%AW;let s=0,n=0;
    if(cx>0&&!aBlk[c-1]){s+=ap[c-1];n++;} if(cx<AW-1&&!aBlk[c+1]){s+=ap[c+1];n++;}
    if(c>=AW&&!aBlk[c-AW]){s+=ap[c-AW];n++;} if(c<AN-AW&&!aBlk[c+AW]){s+=ap[c+AW];n++;}
    ap[c]=n?s/n:0;}
});
const K_CEN=parKernel((lo,hi,ci)=>{
  // 5) velocidade no centro (células finas/passo) e máscara de atividade
  let vm=0;
  for(let cy=lo;cy<hi;cy++)for(let cx=0,ab=0;cx<AW;cx++){const c=cy*AW+cx;
    if((cx&7)===0){ab=aBlkOf(cx,cy);if(aSlp[ab]){aAct.fill(0,c,Math.min(c-cx+AW,c+8));cx+=7;continue;}}
    if(aBlk[c]){ucx[c]=0;ucy[c]=0;aAct[c]=0;continue;}
    const u=(avx[c]+(cx>0?avx[c-1]:0))*.5*AC,v=(avy[c]+(c>=AW?avy[c-AW]:0))*.5*AC;
    ucx[c]=u;ucy[c]=v;const s=(u<0?-u:u)+(v<0?-v:v);if(s>vm)vm=s;
    const pc=ap[c],pl=cx>0&&!aBlk[c-1]?ap[c-1]:pc,pr=cx<AW-1&&!aBlk[c+1]?ap[c+1]:pc,
      pu=cy>0&&!aBlk[c-AW]?ap[c-AW]:pc,pd=cy<AH-1&&!aBlk[c+AW]?ap[c+AW]:pc,gx=(pl-pr)*.5,gy=(pu-pd)*.5;
    agx[c]=gx;agy[c]=gy; // −∇p (Pa/célula grossa)
    const r=aCmp[c];aAct[c]=(s>.04||r>3e-4||r<-3e-4||gx>3e3||gx<-3e3||gy>3e3||gy<-3e3)?1:0;
    if(aAct[c]){aBAct[ab]=1;if(cy<AH-1)aBAct[aBlkOf(cx,cy+1)]=1;} // +1: superfície sente o vento da célula de cima
    if(s>A_UCALM*AC||pc>A_PCALM||pc<-A_PCALM)aCalm[ab]=0;
  }
  PRES[ci*8]=vm;
});
function airStep(){
  if(!airOn) return;
  const AV_MAX=Math.max(.6,1.05*windF/343*C_AIR); // teto da grade: ≥ explosões (.6) e ≥ força máx. do vento
  // 1) agrega células finas: sólidos bloqueiam; fonte térmica Σ ΔT/T dos gases (T−tOld: calor desde o último passo, sem transporte)
  aQ.fill(0);aBg.fill(0);
  const wake=aTick++%A_WAKE===0;
  for(let b=0;b<BN;b++){const h=blkQ[b]&&blkAir[b]&&!wake&&!tkN&&!bodies.length?1:0;aHld[b]=h;blkAir[b]=blkQ[b];}
  par(K_AGG,AH);
  const gb=BUOY*gm;
  // referência do empuxo: densidade média do gás no MESMO nível de potencial (linha horizontal em g uniforme, anel em volta
  // de uma massa). Ar estratificado em equilíbrio hidrostático (comprimido perto da massa) tem b ≈ 0; a hidrostática já está em P.
  if(gb>0||gAny){airLevels();lvS.fill(0);lvN.fill(0);
    for(let c=0;c<AN;c++)if(!aBlk[c]&&aGas[c]){const l=aLev[c];lvS[l]+=aRho[c];lvN[l]++;}
    for(let c=0;c<AN;c++){const l=aLev[c];aBg[c]=lvN[l]?lvS[l]/lvN[l]:RHO_AIR;}}
  if(gb>0||gAny)for(let cy=0;cy<AH;cy++)for(let cx=0;cx<AW;cx++){if((cx&7)===0&&!aCalm[aBlkOf(cx,cy)]){cx+=7;continue;}const c=cy*AW+cx;if(!aBlk[c]&&aGas[c]){const d=aRho[c]-aBg[c];if(d>A_RCALM*aBg[c]||d<-A_RCALM*aBg[c])aCalm[aBlkOf(cx,cy)]=0;}}
  for(let by=0,b=0;by<BH;by++)for(let bx=0;bx<BW;bx++,b++){let sl=wake||!aHld[b]||gAny?0:1;
    for(let dy=-1;dy<=1&&sl;dy++)for(let dx=-1;dx<=1;dx++){const x=bx+dx,y=by+dy;if(x>=0&&y>=0&&x<BW&&y<BH&&!aCalm[y*BW+x]){sl=0;break;}}
    aSlp[b]=sl;}
  PARG[0]=AV_MAX;PARG[1]=gb;PARG[2]=gAny?1:0;PARG[3]=lid?1:0;
  par(K_MOM,AH);par(K_ADV,AH);par(K_CPY,AH);par(K_DIV,AH);
  par(K_PRS,AH);const pm=parMax(0);
  par(K_BLK,AH);
  aCalm.fill(1);aBAct.fill(0);
  par(K_CEN,AH);const vm=parMax(0);
  apMax=pm;avMax=vm;
  // 6) acoplamento com as partículas: adiabática nos gases + transporte/arrasto
  stamp=stamp>=255?1:stamp+1;
  for(let y=1;y<H-1;y++){
    const row=y*W,ltr=rnd()<.5;
    for(let xx=1;xx<W-1;xx++){
      const x=ltr?xx:W-1-xx,i=row+x;
      if(!aBAct[BL[i]]){xx+=ltr?BSZ-1-(x&(BSZ-1)):x&(BSZ-1);continue;}
      let c=AF[i];
      // superfície de líquido/pó: célula grossa sem gás → sente o vento da célula de cima (camada limite)
      if(!aGas[c]&&c>=AW&&aGas[c-AW]&&kind[mat[i-W]]===GAS) c-=AW;
      if(!aAct[c]) continue;
      const m=mat[i],k=kind[m];
      if(k===FIX||bod[i]) continue;
      if(k===GAS){const r=aCmp[c];if(r>1e-7||r<-1e-7){ // aCmp = (p₂/p₁)^((γ−1)/γ)−1 do ar; outros γ: reescala o expoente
        let t=T[i]*(gexp[m]===GX_AIR?1+r:Math.pow(1+r,gexp[m]/GX_AIR));T[i]=t>6000?6000:t<2?2:t;}}
      if(mv[i]===stamp) continue;
      const f=cplA[m]; if(!f) continue;
      let u=ucx[c],v=ucy[c];
      if(k!==GAS){ // arrasto dv/dt = k·(u_ar − v) + empurrão −∇p/ρ; gravidade e voo em flyStep
        const pg=pgA[m];u+=agx[c]*pg;v+=agy[c]*pg;
        if((u<0?-u:u)+(v<0?-v:v)<thrA[m]) continue;
        const a=f*.6;pvx[i]+=(u-pvx[i])*a;pvy[i]+=(v-pvy[i])*a;flyOn=true;
        // grão/gota apoiado: arrasto também rola/escorrega direto (prob. ∝ excesso sobre o limiar), subindo na diagonal se preciso
        const au=u<0?-u:u; if(au<=thrA[m]||mv[i]===stamp) continue;
        if(rnd()<(au-thrA[m])*f){const d=u>0?1:-1,j=i+d;
          if(kind[mat[j]]===GAS&&mv[j]!==stamp) swap(i,j);
          else if(kind[mat[j-W]]===GAS&&mv[j-W]!==stamp&&rnd()<.6) swap(i,j-W);}
        continue;}
      const ax=u<0?-u:u,ay=v<0?-v:v,s=ax+ay; if(s<.02) continue;
      // um sorteio: escolhe o eixo ∝ |componente| e reaproveita a fração como 2º número uniforme
      const rs=rnd()*s;let p,d,r2;
      if(rs<ax){p=ax;d=u>0?1:-1;r2=rs/ax;}else{p=ay;d=v>0?W:-W;r2=(rs-ax)/ay;}
      if(k!==GAS){p=(p-thrA[m])*f;if(p<=0)continue;}
      if(r2>=p) continue;
      const j=i+d,mj=mat[j];
      if(kind[mj]!==GAS||mv[j]===stamp) continue;
      if(k===GAS&&kind[mj]===GAS){ // troca é simétrica: só a célula "diferente" é advectada (senão o ar de trás a devolve)
        if(m===AR){if(mj!==AR)continue;let a=T[i]-293.15,b=T[j]-293.15;a=a<0?-a:a;b=b<0?-b:b;if(a<b+.5)continue;}
        else if(mj===m)continue;}
      swap(i,j);
    }
  }
}

// ================= ferramentas de ar =================
// Vento: arrastar empurra o ar na direção do gesto. Ciclone: vórtice de Rankine (anti-horário; Shift = horário).
// Vento = jato sustentado (ventilador): enquanto o botão está pressionado, relaxa o ar do pincel para
// a velocidade-alvo na direção do último arrasto (|alvo| = pico da rapidez do gesto no traço, até a força máx.).
// Direção = média de vetores unitários; eventos sem deslocamento (mouse parado/tremendo na mesma célula) não
// a alteram nem enfraquecem → segurar parado mantém o jato na direção do arrasto.
let windDX=0,windDY=0,windS=0;
function airWindDir(dx,dy){const d=Math.hypot(dx,dy);if(d<1e-6)return;
  windDX=windDX*.6+dx/d*.4;windDY=windDY*.6+dy/d*.4;if(d>windS)windS=d;}
function airWind(x,y){
  const d=Math.hypot(windDX,windDY); if(!airOn||d<.05) return;
  const WM=windF/343*C_AIR,sp=WM*Math.min(1,.35+windS/3),tu=windDX/d*sp,tv=windDY/d*sp;
  const R=Math.max(1.5,(brush+2)/AC),X=(x+.5)/AC,Y=(y+.5)/AC;
  const x0=Math.max(0,X-R|0),x1=Math.min(AW-1,X+R+1|0),y0=Math.max(0,Y-R|0),y1=Math.min(AH-1,Y+R+1|0);
  for(let cy=y0;cy<=y1;cy++)for(let cx=x0;cx<=x1;cx++){const c=cy*AW+cx;if(aBlk[c])continue;
    const r=Math.hypot(cx+.5-X,cy+.5-Y);if(r>R)continue;const w=.5*(1-r/R*.5);
    aCalm[BL[(c/AW|0)*AC*W+c%AW*AC]]=0;avx[c]+=(tu-avx[c])*w;avy[c]+=(tv-avy[c])*w;}
}
function airCyclone(x,y,cw){aCalm.fill(0);
  if(!airOn) return;
  const R=Math.max(2,(brush+2)/AC),RR=R*1.6,X=(x+.5)/AC,Y=(y+.5)/AC,S=.83*windF/343*C_AIR*(cw?-1:1);
  const x0=Math.max(0,X-RR|0),x1=Math.min(AW-1,X+RR+1|0),y0=Math.max(0,Y-RR|0),y1=Math.min(AH-1,Y+RR+1|0);
  const vt=r=>r<R?S*r/R:S*R/r*(1-(r-R)/(RR-R)); // Rankine, cauda zerando em RR
  for(let cy=y0;cy<=y1;cy++)for(let cx=x0;cx<=x1;cx++){const c=cy*AW+cx;if(aBlk[c])continue;
    let rx=cx+1-X,ry=cy+.5-Y,r=Math.hypot(rx,ry); // face x em (cx+1, cy+.5)
    if(r>.05&&r<RR){const t=vt(r)*ry/r;avx[c]+=(t-avx[c])*.25;}
    rx=cx+.5-X;ry=cy+1-Y;r=Math.hypot(rx,ry);   // face y em (cx+.5, cy+1)
    if(r>.05&&r<RR){const t=-vt(r)*rx/r;avy[c]+=(t-avy[c])*.25;}
  }
}

// ================= explosivos =================
// Carga conectada detona inteira no mesmo passo (velocidade de detonação ~8 km/s ≫ 1 célula/passo).
// Pico de sobrepressão da onda de choque: Mills (1987), ΔP[kPa] = 1772/Z³ − 114/Z² + 108/Z, Z = R/W^(1/3) (m/kg^(1/3)),
// W em kg de TNT equivalente; sólido rompe se a pressão refletida (2·ΔP) supera a resistência.
// A frente se propaga por busca em largura (contorna obstáculos, para em paredes que resistem).
const exW=new Float32Array(NM),exTd=new Float32Array(NM),exSh=new Float32Array(NM);
for(let m=0;m<NM;m++){const e=D[m].ex;if(e){exW[m]=e[0];exTd[m]=e[1];exSh[m]=e[2];}}
function mills(Z){if(Z<.1)Z=.1;const iz=1/Z;return (1772*iz*iz*iz-114*iz*iz+108*iz)*1e3;}
const ZCUT=5.2,EX_BMAX=4096; // 2·ΔP(Z) < ~60 kPa: abaixo do material mais fraco
const exQ=new Int32Array(N),exO=new Int32Array(N),exSeen=new Uint16Array(N),exDist=new Uint16Array(N),
  exPar=new Int32Array(N),exBH=new Int32Array(EX_BMAX),exNext=new Int32Array(N),exPrev=new Int32Array(N),
  detL=new Int32Array(8192),detWq=new Float32Array(8192);
const EX_DX=[-1,1,0,0,-1,1,-1,1],EX_DY=[0,0,-1,1,-1,-1,1,1],EX_DC=[10,10,10,10,14,14,14,14];
let exStamp=0,detN=0,nBlasts=0;
function detonate(i,w){if(detN<detL.length){detL[detN]=i;detWq[detN]=w;detN++;}}
function explodeStep(){
  if(!detN) return;
  exStamp=exStamp>=65535?1:exStamp+1;const S=exStamp;
  let qh=0,qt=0,Wt=0;
  for(let n=0;n<detN;n++){const i=detL[n];if(exSeen[i]===S)continue;exSeen[i]=S;exQ[qt++]=i;Wt+=detWq[n];}
  detN=0;
  while(qh<qt){const i=exQ[qh++];
    for(let n=0;n<4;n++){const j=n===0?i-1:n===1?i+1:n===2?i-W:i+W;
      if(exSeen[j]!==S&&exW[mat[j]]>0&&!(tkN&&tkM[i]!==tkM[j])){exSeen[j]=S;exQ[qt++]=j;}}}
  const ns=qt,inj=airOn&&blastOn;
  for(let a=0;a<ns;a++){const i=exQ[a],w=exW[mat[i]]||.4;Wt+=exW[mat[i]];
    setCell(i,FOGO,2800+rnd()*800);life[i]=25+(rnd()*40|0);exO[i]=i;
    if(inj){if(tkM[i])tkE+=BLAST_KG*w;else aInj[AF[i]]+=BLAST_KG*w;}} // no campo: energia guardada até soltar
  nBlasts++;
  if(typeof muBlast==='function')muBlast(exQ[0],ns,Wt); // mundo.js: faíscas e ejeção
  if(tkN&&tkM[exQ[0]]&&blastOn)tkW+=Wt; // explosão presa na telecinese: rendimento guardado, onda refeita ao soltar
  if(!blastOn||Wt<=0) return;
  const cw=Math.cbrt(Wt),Rmax=ZCUT*cw/DX,Rf=3*Math.cbrt(ns)+2;
  const maxB=Math.min(EX_BMAX-1,Math.ceil(Rmax*10.9));
  exBH.fill(-1,0,maxB+1);
  let qCnt=ns;
  for(let a=0;a<ns;a++){const i=exQ[a];exDist[i]=0;exPar[i]=-1;const h=exBH[0];exNext[i]=h;exPrev[i]=-1;if(h>=0)exPrev[h]=i;exBH[0]=i;}
  for(let b=0;b<=maxB&&qCnt>0;b++){
    while(exBH[b]>=0){
      const i=exBH[b],nx=exNext[i];exBH[b]=nx;if(nx>=0)exPrev[nx]=-1;qCnt--;
      const x=i%W,y=(i/W)|0,o=exO[i];
      if(b>0){
        const ox=o%W,oy=(o/W)|0,dx=x-ox,dy=y-oy,de=Math.hypot(dx,dy),dpath=b*.1;
        const det=dpath>1.08*de?dpath-1.08*de:0,rel=de>1?det/de:0;
        const duse=det>0?dpath:de,atten=det>0?Math.exp(-.55*det-6*rel):1;
        const dp=mills((duse*DX+.05)/cw)*atten;
        if(dp<30e3) continue; // abaixo do limiar de dano/propagação (ou na sombra profunda de parede)
        const m=mat[i];
        if(exW[m]>0){detonate(i,0);continue;} // detonação por simpatia no passo seguinte
        if(kind[m]===FIX){
          const s=strA[m]; if(!s||2*dp<s) continue;
          breakFixed(i,m);
        }
        if(FISS[mat[i]]){const c=Math.min(1.6,2*dp/2e9);if(c>cmp[i])cmp[i]=c;} // implosão: choque comprime o núcleo (ρ↑ → massa crítica ∝ 1/ρ²)
        {const mm=mat[i],k=kind[mm]; // impulso nos detritos: Δv ∝ ΔP/ρ (radial ou direção da frente difratada)
          if(k!==GAS&&k!==FIX){let v=dp/(Math.max(rho0[mm],20)*FLYK);
            if(v>.08){if(v>FLY_MAX)v=FLY_MAX;let ux,uy;
              if(det>0){let p=i;for(let s=0;s<4&&exPar[p]>=0;s++)p=exPar[p];
                const px=x-(p%W),py=y-((p/W)|0),pd=Math.hypot(px,py)||1;ux=px/pd;uy=py/pd;}
              else{const d=de+.5;ux=dx/d;uy=dy/d;}
              pvx[i]+=v*ux;pvy[i]+=v*uy-v*.25;flyOn=true;}}}
        const deff=det>0?dpath+4*det:de;
        if(deff<Rf){const f=1-deff/Rf,mm=mat[i],k=kind[mm];
          const Tf=1300+1800*f; // temperatura da bola de fogo aqui: aquece até ela, nunca além
          if(mm===AR||mm===FUMACA||mm===FOGO){setCell(i,FOGO,Tf);life[i]=8+(rnd()*30|0);} // só o ar vira chama; outros gases (vapores) mantêm a massa
          else if(ignA[mm]>0) ignite(i);
          else if(T[i]<Tf){const t=T[i]+(k===GAS?Tf:150*f);T[i]=t>Tf?Tf:t;}}
      }
      for(let n=0;n<8;n++){
        const sx=EX_DX[n],sy=EX_DY[n],jx=x+sx,jy=y+sy;
        if(jx<1||jx>W-2||jy<1||jy>H-2) continue;
        const j=i+sx+sy*W;
        if(tkN&&tkM[i]!==tkM[j]) continue; // frente de choque não cruza a borda da telecinese
        if(kind[mat[j]]===FIX&&!strA[mat[j]]) continue;
        if(sx&&sy&&(kind[mat[i+sx]]===FIX||kind[mat[i+sy*W]]===FIX||(tkN&&(tkM[i+sx]!==tkM[i]||tkM[i+sy*W]!==tkM[i])))) continue;
        const nc=b+EX_DC[n]; if(nc>maxB) continue;
        if(exSeen[j]===S){
          if(nc>=exDist[j]) continue;
          const ob=exDist[j],pr=exPrev[j],ne=exNext[j];
          if(pr>=0)exNext[pr]=ne;else exBH[ob]=ne;
          if(ne>=0)exPrev[ne]=pr;
        }else{exSeen[j]=S;qCnt++;}
        exDist[j]=nc;exO[j]=o;exPar[j]=i;
        const h=exBH[nc];exNext[j]=h;exPrev[j]=-1;if(h>=0)exPrev[h]=j;exBH[nc]=j;
      }
    }
  }
}

// ================= detritos balísticos =================
// grãos/líquidos com momento próprio: voam em linha reta por células de gás, gravidade + arrasto, ricocheteiam/perdem energia ao colidir
const FLYK=160,FLY_MAX=5;let flyOn=false;
function flyStep(){
  if(!flyOn) return;
  let qMask=0,x0=W,x1=0,y0=H,y1=0;
  for(let y=1;y<H-1;y++){const row=y*W;
    for(let x=1;x<W-1;x++){const i=row+x,vx=pvx[i],vy=pvy[i];
      if(vx===0&&vy===0) continue;
      const k=kind[mat[i]];
      if(k===GAS||k===FIX||bod[i]){pvx[i]=0;pvy[i]=0;continue;}
      qMask|=1<<((vx>=0?1:0)|(vy>=0?2:0));
      if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
    }}
  if(!qMask){flyOn=false;return;}
  stamp=stamp>=255?1:stamp+1;
  const g=.04*gm,fr=rnd();let any=false;
  for(let qd=0;qd<4;qd++){
    if(!(qMask&(1<<qd))) continue;
    const xr=qd&1,yr=qd&2;
    for(let y=yr?y1:y0;yr?y>=y0:y<=y1;yr?y--:y++){const row=y*W;
      for(let x=xr?x1:x0;xr?x>=x0:x<=x1;xr?x--:x++){let i=row+x;
        let vx=pvx[i],vy=pvy[i]; if((vx===0&&vy===0)||mv[i]===stamp) continue;
        if(((vx>=0?1:0)|(vy>=0?2:0))!==qd) continue;
        const m=mat[i],k=kind[m];
        if(k===GAS||k===FIX||bod[i]){pvx[i]=0;pvy[i]=0;continue;}
        vx+=gfx[i];vy+=g+gfy[i];vx*=.97;vy*=.97; // + gravidade local (grav.js)
        const s=Math.abs(vx)>Math.abs(vy)?Math.abs(vx):Math.abs(vy);
        if(s<.08){pvx[i]=0;pvy[i]=0;continue;}
        any=true;pvx[i]=vx;pvy[i]=vy;
        let n=s|0; if(fr<s-n) n++;
        const sx=vx/s,sy=vy/s;let fx=x+.5,fy=y+.5;
        for(let q=0;q<n;q++){
          fx+=sx;fy+=sy;const j=((fy|0)*W)+(fx|0);
          if(j===i) continue;
          if(fx<1||fx>=W-1||fy<1||fy>=H-1||kind[mat[j]]!==GAS||(tkN&&tkM[i]!==tkM[j])){ // borda da telecinese = parede
            // colisão com matéria móvel (líquido/pó/sólido solto): transfere momento ∝ ρᵢ/(ρᵢ+ρⱼ), respinga e empurra
            if(fx>=1&&fx<W-1&&fy>=1&&fy<H-1&&!(tkN&&tkM[i]!==tkM[j])&&!bod[j]){
              const kj=kind[mat[j]];
              if(kj===LIQ||kj===POW||kj===MOV){
                const ri=densOf(i),rj=densOf(j),f=ri/(ri+rj);
                let jvx=pvx[j]+vx*f*.85,jvy=pvy[j]+vy*f*.85;
                if(kj===LIQ){jvx+=(rnd()-.5)*s*f*.5;jvy-=(vy<0?-vy:vy)*f*.25;}
                const jv=Math.hypot(jvx,jvy); if(jv>FLY_MAX){jvx*=FLY_MAX/jv;jvy*=FLY_MAX/jv;}
                pvx[j]=jvx;pvy[j]=jvy;any=true;
                if(kj===LIQ&&ri>rj*.6){ // mergulha no líquido deslocando gota para o gás vizinho (respingo)
                  const d=rnd()<.5?1:-1,jx=j%W,jy=(j/W)|0;
                  let sp=-1;
                  const c0=j-W,c1=j+d,c2=j-W+d,c3=j-d;
                  if(jy>1&&kind[mat[c0]]===GAS&&!(tkN&&tkM[j]!==tkM[c0])) sp=c0;
                  else if(jx+d>=1&&jx+d<W-1&&kind[mat[c1]]===GAS&&!(tkN&&tkM[j]!==tkM[c1])) sp=c1;
                  else if(jy>1&&jx+d>=1&&jx+d<W-1&&kind[mat[c2]]===GAS&&!(tkN&&tkM[j]!==tkM[c2])) sp=c2;
                  else if(jx-d>=1&&jx-d<W-1&&kind[mat[c3]]===GAS&&!(tkN&&tkM[j]!==tkM[c3])) sp=c3;
                  if(sp>=0){swap(j,sp);swap(i,j);i=j;const dr=1-(1-f)*.55;vx*=dr;vy*=dr;pvx[i]=vx;pvy[i]=vy;continue;}
                  if(ri>rj){swap(i,j);i=j;const dr=1-(1-f)*.65;vx*=dr;vy*=dr;pvx[i]=vx;pvy[i]=vy;break;}
                }else if((kj===POW||kj===MOV)&&f>.25){ // empurra 1 célula adiante se houver gás
                  const j2=j+(j-i),x2=j2%W,y2=(j2/W)|0;
                  if(x2>=1&&x2<W-1&&y2>=1&&y2<H-1&&!bod[j2]&&kind[mat[j2]]===GAS&&!(tkN&&tkM[j]!==tkM[j2])){
                    swap(j,j2);swap(i,j);i=j;const dr=1-(1-f)*.8;vx*=dr;vy*=dr;pvx[i]=vx;pvy[i]=vy;break;}
                }
              }
            }
            if(gLoc[i]&&gTa[i]>1e-4){ // gravidade local (grav.js): "chão" e "acima" relativos a g, não ao eixo y
              const a=gTa[i],ux=gTx[i]/a,uy=gTy[i]/a,vp=vx*ux+vy*uy,vq=vx*uy-vy*ux,o=gO[i],jg=i+GDIR[o],ju=i-GDIR[o];
              if(vp>=0&&kind[mat[jg]]!==GAS){pvx[i]=0;pvy[i]=0;break;} // pousou: escorrega/espalha em gravMove
              if((vq<0?-vq:vq)>(vp<0?-vp:vp)&&ju>=W&&ju<N-W&&kind[mat[ju]]===GAS&&!(tkN&&tkM[i]!==tkM[ju])){swap(i,ju);i=ju;fx=i%W+.5;fy=(i/W|0)+.5;pvx[i]*=.85;pvy[i]*=.85;continue;}
              pvx[i]*=.45;pvy[i]*=.45;break;}
            // arraste de superfície: bloqueado na horizontal → sobe na diagonal se houver gás (ondas, spray, monte a jusante)
            const ju=j-W;if(fx>=1&&fx<W-1&&fy>=2&&(vx<0?-vx:vx)>(vy<0?-vy:vy)&&kind[mat[ju]]===GAS&&!(tkN&&tkM[i]!==tkM[ju])){swap(i,ju);i=ju;fy-=1;pvx[i]*=.85;continue;}
            pvx[i]*=.45;pvy[i]=pvy[i]>0&&(fy|0)!==y?-pvy[i]*.45:pvy[i]*.3;break;} // ricocheteia no chão
          swap(i,j);i=j;
        }
      }}
  }
  flyOn=any;
}

// ================= vista do fluxo de ar (sobreposição) =================
const TRN=1400,trX=new Float32Array(TRN),trY=new Float32Array(TRN),trL=new Int16Array(TRN);
function drawAir(oc,sx,sy,dpr,fn){
  if(!airOn) return;
  const k=Math.max(.5,steps)*1.6;oc.lineCap='round';
  const B=[[],[],[]];
  for(let p=0;p<TRN;p++){
    if(trL[p]<=0){trX[p]=1+rnd()*(W-2);trY[p]=1+rnd()*(H-2);trL[p]=40+(rnd()*60|0);}
    const c=AF[(trY[p]|0)*W+(trX[p]|0)];
    if(aBlk[c]){trL[p]=0;continue;}
    const u=ucx[c],v=ucy[c],s=Math.hypot(u,v);trL[p]--;
    if(s<.01){if(rnd()<.05)trL[p]=0;continue;}
    const x0=trX[p],y0=trY[p];trX[p]+=u*k;trY[p]+=v*k;
    if(trX[p]<1||trX[p]>W-1||trY[p]<1||trY[p]>H-1){trL[p]=0;continue;}
    const b=s<.08?0:s<.35?1:2,e=Math.min(4,2+s*6);
    B[b].push(x0*sx,y0*sy,(x0+u*k*e)*sx,(y0+v*k*e)*sy);
  }
  const col=['rgba(150,200,255,.35)','rgba(190,235,255,.6)','rgba(255,255,255,.85)'];
  oc.lineWidth=1.3*dpr;
  for(let b=0;b<3;b++){const L=B[b];if(!L.length)continue;oc.strokeStyle=col[b];oc.beginPath();
    for(let q=0;q<L.length;q+=4){oc.moveTo(L[q],L[q+1]);oc.lineTo(L[q+2],L[q+3]);}oc.stroke();}
  oc.lineCap='butt';
}
