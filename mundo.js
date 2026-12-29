// ================= mundo.js: partículas livres, pólvora/metano, criaturas, gerador de caverna =================
(()=>{
// ---- partículas livres (fora da grade) ----
// posição/velocidade contínuas (células, células/passo); ao bater em matéria, matéria (pM≠FOGO) volta à grade
// na última célula de gás atravessada (ou na livre mais próxima; sem nenhuma, espera): nunca some.
// Só a faísca (pM=FOGO, sem massa) some: acende/aquece o que tocar.
const PMAX=8192;
const pX=new Float32Array(PMAX),pY=new Float32Array(PMAX),pVX=new Float32Array(PMAX),pVY=new Float32Array(PMAX),pT=new Float32Array(PMAX),
  pM=new Uint8Array(PMAX),pL=new Uint8Array(PMAX),pS=new Uint8Array(PMAX),
  pLat=new Float32Array(PMAX),pQ=new Float64Array(PMAX); // calor latente e carga viajam com a matéria
const MS=new Int32Array(2); // [0] nº de partículas, [1] criaturas/pó ativos (compartilhado c/ a página)
let embP=.002,muTick=0,muBQ=-1,muBN=0,muBW=0;
const P_VMAX=12,EMB_MAX=48; // velocidade máx. (células/passo); faíscas novas de fogo por passo
function pSpawn(x,y,vx,vy,m,t,l){
  if(MS[0]>=PMAX)return -1;const k=MS[0]++;
  pX[k]=x;pY[k]=y;pVX[k]=vx;pVY[k]=vy;pM[k]=m;pT[k]=t;pL[k]=l;pS[k]=(rnd()*8)|0;pLat[k]=0;pQ[k]=0;return k;}
function pKill(k){const e=--MS[0];if(k!==e){pX[k]=pX[e];pY[k]=pY[e];pVX[k]=pVX[e];pVY[k]=pVY[e];pM[k]=pM[e];pT[k]=pT[e];pL[k]=pL[e];pS[k]=pS[e];pLat[k]=pLat[e];pQ[k]=pQ[e];}}
const isFree=j=>{const m=mat[j];return kind[m]===GAS&&!isWall(m)&&!bod[j]&&!(tkN&&tkM[j]);};
// busca em largura a partir de c, sem atravessar sólido fixo/peça/telecinese: célula de gás mais próxima (air: só ar comum)
const nfQ=new Int32Array(N),nfS=new Int32Array(N),NF_MAX=20000;let nfN=0;
function nearFree(c,air){
  nfN++;let h=0,t=0;nfQ[t++]=c;nfS[c]=nfN;
  while(h<t&&h<NF_MAX){const i=nfQ[h++];
    if(isFree(i)&&(!air||mat[i]===AR))return i;
    for(let n=0;n<4;n++){const j=n===0?i-W:n===1?i-1:n===2?i+1:i+W,x=j%W;
      if(j<W||j>=N-W||x<1||x>W-2||nfS[j]===nfN||kind[mat[j]]===FIX||bod[j]||(tkN&&tkM[j]))continue;
      nfS[j]=nfN;nfQ[t++]=j;}}
  return -1;
}
function pPlace(k,c){ // matéria volta à grade em c ou na célula livre mais próxima; false = sem lugar (continua partícula)
  if(!isFree(c)&&(c=nearFree(c,false))<0)return false;
  const g=mat[c];
  if(g!==AR&&g!==FOGO&&g!==FUMACA){const e=nearFree(c,true);if(e<0)return false;swapRaw(c,e);} // vapor, metano…: desloca, não apaga
  setCell(c,pM[k],pT[k]);life[c]=pL[k];shade[c]=pS[k];lat[c]=pLat[k];chg[c]=pQ[k];
  let vx=pVX[k],vy=pVY[k];const s=Math.hypot(vx,vy);if(s>FLY_MAX){vx*=FLY_MAX/s;vy*=FLY_MAX/s;}
  pvx[c]=vx;pvy[c]=vy;if(vx||vy)flyOn=true; // momento inteiro: a colisão (transferência, respingo) é a de flyStep
  return true;
}
function pSpark(k,j){ // faísca toca a célula j
  const mj=mat[j];
  if(ignA[mj]>0&&!(kind[mj]===GAS&&mj!==METANO)){if(kind[mj]===GAS||life[j]===0)ignite(j);}
  else if(mj===POLVORA||exW[mj]>0){if(T[j]<700)T[j]=700;}
  else if(kind[mj]!==GAS&&!isWall(mj)&&CvA[mj]>0){const dT=40/CvA[mj];T[j]+=dT>60?60:dT;}
}
function particleStep(){
  const g=.04*gm;
  for(let k=MS[0]-1;k>=0;k--){
    const m=pM[k],sp=m===FOGO;
    if(sp){if(pL[k]===0){pKill(k);continue;}pL[k]--;}
    let x=pX[k],y=pY[k],vx=pVX[k],vy=pVY[k];
    if(y<1&&lid){if(sp){pKill(k);continue;}y=1.01;pY[k]=y;} // tampa fechou com detrito acima dela
    const ci=y<1?-1:(y|0)*W+(x|0);
    if(!sp&&ci>=0&&!isFree(ci)){ // outra matéria ocupou a célula: volta à grade ao lado
      if(pPlace(k,ci))pKill(k);else pVX[k]=pVY[k]=0;continue;}
    if(ci>=0&&ci<N){vx+=gfx[ci];vy+=gfy[ci];}
    vy+=sp?g*.25:g; const dr=sp?.96:.992;vx*=dr;vy*=dr;
    const s2=vx*vx+vy*vy; // limite pela norma euclidiana (máximo por eixo faria a frente quadrada)
    if(s2>P_VMAX*P_VMAX){const f=P_VMAX/Math.sqrt(s2);vx*=f;vy*=f;}
    const n=Math.ceil(Math.max(vx<0?-vx:vx,vy<0?-vy:vy))||1,sx=vx/n,sy=vy/n;
    let prev=ci,dead=false,hit=-1;
    for(let q=0;q<n;q++){
      const nx=x+sx,ny=y+sy;
      if(nx<1||nx>=W-1){if(sp){dead=true;break;}vx=-vx*.4;break;} // paredes laterais: quica
      if(ny>=H-1){if(sp){dead=true;break;}vy=-Math.abs(vy)*.3;break;} // chão
      if(ny<1){if(lid){if(sp){dead=true;break;}vy=Math.abs(vy)*.3;break;} // tampa: quica
        if(sp){dead=true;break;}x=nx;y=ny;prev=-1;continue;} // céu aberto: sobe além da tela e cai de volta
      const j=(ny|0)*W+(nx|0);
      if(j!==prev){
        const mj=mat[j];
        if(kind[mj]!==GAS||isWall(mj)||(tkN&&tkM[j])||bod[j]){ // colisão
          if(sp){pSpark(k,j);dead=true;break;}
          if(prev>=0){
            const sj=Math.hypot(vx,vy);
            if(!bod[j]&&!(tkN&&tkM[j])&&kind[mj]===LIQ&&sj>1.5&&rnd()<.5){ // respinga: empurra o líquido e ricocheteia
              pvx[j]+=vx*.3;pvy[j]+=vy*.3;flyOn=true;vx=-vx*.3+(rnd()-.5);vy=-Math.abs(vy)*.35;x=prev%W+.5;y=((prev/W)|0)+.5;break;}
            hit=prev;break;}
          hit=kind[mj]===FIX||bod[j]||(tkN&&tkM[j])?-2:j;break; // veio de cima da tela: -2 = topo tapado, quica
        }
        if(sp&&mj===METANO&&rnd()<.4){ignite(j);dead=true;break;}
        if(sp&&(mj===AGUA||mj===VAPOR)){dead=true;break;}
        prev=j;
      }
      x=nx;y=ny;
    }
    if(dead){pKill(k);continue;}
    if(hit===-2)vy=-Math.abs(vy)*.3;
    pX[k]=x;pY[k]=y;pVX[k]=vx;pVY[k]=vy;
    if(hit<0&&!sp&&y>=1&&Math.abs(vx)<.05&&Math.abs(vy)<.05)hit=(y|0)*W+(x|0);
    if(hit>=0){if(pPlace(k,hit))pKill(k);else pVX[k]=pVY[k]=0;}
  }
}
// explosão (air.js chama no passo da detonação): guarda o centro; ejeção feita no fim do passo (depois do impulso)
function muBlast(c,ns,w){muBQ=c;muBN=ns;muBW=w;}
function blastEject(){
  const c=muBQ;muBQ=-1;if(c<0)return;
  const cx=c%W,cy=(c/W)|0,R=Math.min(60,(8+14*Math.cbrt(Math.max(muBW,.001)))|0);
  // detritos rápidos da grade viram partículas livres (voam liso, além do limite da grade)
  for(let dy=-R;dy<=R;dy++)for(let dx=-R;dx<=R;dx++){
    const x=cx+dx,y=cy+dy;if(x<1||x>W-2||y<1||y>H-2||dx*dx+dy*dy>R*R)continue;
    const i=y*W+x,m=mat[i],k=kind[m];
    if((k!==LIQ&&k!==POW)||bod[i]||tkM[i]||rA[i]>0)continue;
    const v=Math.hypot(pvx[i],pvy[i]);if(v<1)continue;
    if(rnd()>.12)continue; // só uma fração vira partícula livre (efeito); o resto segue a física da grade
    const p=pSpawn(x+.5,y+.5,pvx[i],pvy[i],m,T[i],life[i]);if(p<0)break; // mesmo momento que o choque deu
    pS[p]=shade[i];pLat[p]=lat[i];pQ[p]=chg[i];
    setCell(i,AR,T[i]);
  }
  const ns=Math.min(400,20+muBN*4+(muBW*80|0)); // faíscas
  for(let n=0;n<ns;n++){const a=rnd()*6.283,v=1+rnd()*Math.min(P_VMAX-1,3+3*Math.cbrt(muBW));
    pSpawn(cx+.5,cy+.5,Math.cos(a)*v,Math.sin(a)*v-.6,FOGO,1500,20+(rnd()*50|0));}
}
// ---- criaturas (sólidos fixos; movimento próprio) ----
// verme: cabeça VERME (life = dir | comprimento<<2); deixa corpo VERMEC (life = passos restantes) que some atrás
// bicho: life = dir | energia<<1; vagalume: life = direção (0..7)
const DX4=[1,0,-1,0],DY4=[0,1,0,-1],DX8=[1,1,0,-1,-1,-1,0,1],DY8=[0,1,1,1,0,-1,-1,-1];
const DIG=new Uint8Array(NM);for(const m of [SOLO,AREIA,ENTULHO,CINZA,CACOS,SAL,MADEIRA,MADEIRAE,ISOPOR,ISOPORC,GELO,GRANIZO,POLVORA,VIDA,VIDAM,BICHO,VAGALUME,LIMALHA,SANGUE])DIG[m]=1;
const FOOD=new Uint8Array(NM);for(const m of [MADEIRA,MADEIRAE,MEL,VIDA,VIDAM,CINZA])FOOD[m]=1;
const CRIT=new Uint8Array(NM);for(const m of [VERME,VERMEC,BICHO,VAGALUME])CRIT[m]=1;
const HURT=new Uint8Array(NM);for(const m of [FOGO,LAVA,HNO3,CORIO])HURT[m]=1;
const muMv=new Uint8Array(N);
const free=j=>{const m=mat[j];return kind[m]===GAS&&!isWall(m)&&!bod[j]&&!tkM[j];};
function critDie(i){const t=T[i];setCell(i,SANGUE,t<280?280:t);}
function critHurt(i){
  const t=T[i];if(t>343||t<255||ionL[i]>.05||radF[i]>50)return true;
  const a=mat[i-1],b=mat[i+1],c=mat[i-W],d=mat[i+W];
  return HURT[a]||HURT[b]||HURT[c]||HURT[d];
}
function worm(i,x,y){
  let l=life[i];if(!l){l=(rnd()*4|0)|((10+(rnd()*14|0))<<2);life[i]=l;}
  let d=l&3,len=l>>2;
  const r=rnd();
  const ord=r<.75?[d,(d+1)&3,(d+3)&3,(d+2)&3]:r<.875?[(d+1)&3,d,(d+3)&3,(d+2)&3]:[(d+3)&3,d,(d+1)&3,(d+2)&3];
  let j=-1,nd=d,ate=0;
  for(let p=0;p<4&&j<0;p++){const dd=ord[p],xx=x+DX4[dd],yy=y+DY4[dd];
    if(xx<2||xx>W-3||yy<2||yy>H-3)continue;
    const c=yy*W+xx,mc=mat[c];
    if(DIG[mc]&&!bod[c]&&!tkM[c]){j=c;nd=dd;ate=mc;}
    else if(free(c)&&(p>=1||rnd()<.35)){j=c;nd=dd;} // no ar: tende a voltar para a terra
  }
  if(j<0)return;
  if(ate===BICHO||ate===VAGALUME)len+=3;else if(ate&&rnd()<.03)len++;
  if(len>60)len=60;
  const t=T[i];
  setCell(j,VERME,t);life[j]=nd|(len<<2);muMv[j]=muTick;
  setCell(i,VERMEC,t);life[i]=len;muMv[i]=muTick;
}
function bicho(i,x,y){
  let l=life[i];if(!l){l=(rnd()<.5?1:0)|(70<<1);life[i]=l;}
  let dir=l&1,en=l>>1;
  const b=i+W;
  if(free(b)){swapRaw(i,b);muMv[b]=muTick;return;} // cai
  if(kind[mat[i-W]]===LIQ&&rnd()<.05)en-=3; // afogando
  if(rnd()<.015)en--; // fome
  for(const j of [i-1,i+1,i-W,i+W])if(FOOD[mat[j]]&&!tkM[j]&&rnd()<.03){setCell(j,AR,T[j]);en+=18;break;}
  if(en<=0){critDie(i);return;}
  if(en>110){ // reproduz
    for(const j of [i-1,i+1,i-W])if(free(j)){setCell(j,BICHO,T[i]);life[j]=(rnd()<.5?1:0)|(40<<1);muMv[j]=muTick;en-=55;break;}}
  const f=dir?1:-1;
  for(let k=1;k<=6;k++){const xx=x+f*k;if(xx<1||xx>W-2)break;const m=mat[i+f*k];if(HURT[m]){dir^=1;break;}if(kind[m]===FIX)break;}
  life[i]=dir|(Math.min(127,en)<<1);
  if(rnd()<.45)return;
  const g=dir?1:-1,j=i+g;
  if(free(j)){swapRaw(i,j);muMv[j]=muTick;return;}
  const u=j-W;
  if(free(u)&&free(i-W)){swapRaw(i,u);muMv[u]=muTick;return;} // sobe degrau
  life[i]=(dir^1)|(Math.min(127,en)<<1);
}
function firefly(i,x,y){
  let d=life[i]&7;const r=rnd();
  if(r<.3)d=(d+1)&7;else if(r<.6)d=(d+7)&7;
  if(y<6)d=2;
  life[i]=d|(life[i]&0xf8);
  if(rnd()<.35)return;
  const j=i+DX8[d]+DY8[d]*W;
  if(free(j)){swapRaw(i,j);muMv[j]=muTick;}else life[i]=((d+4)&7)|(life[i]&0xf8);
}
// ---- passo ----
MS[1]=1;
function muStep(){
  if(++muTick>255)muTick=1;
  const T0=muTick;
  if(MS[0])particleStep();
  blastEject();
  if(!MS[1])return;
  let any=0,emb=0,nF=0;
  for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){const i=y*W+x,m=mat[i];
    if(m===AR||m===PAREDE)continue;
    if(m===FOGO){any=1;nF++;if(rnd()<embP){emb++;pSpawn(x+.5,y+.5,(rnd()-.5)*.6,-.4-rnd()*.8,FOGO,1200,15+(rnd()*45|0));}continue;}
    if(m===POLVORA){any=1;
      if(tkM[i])continue;
      let hot=T[i]>523||ionL[i]>.05;
      if(!hot){const a=mat[i-1],b=mat[i+1],c=mat[i-W],d=mat[i+W];hot=a===FOGO||b===FOGO||c===FOGO||d===FOGO;}
      if(hot&&rnd()<.35){detonate(i,.004);if(rnd()<.5)pSpawn(x+.5,y+.5,(rnd()-.5)*3,-1-rnd()*2.5,FOGO,1500,20+(rnd()*30|0));}
      continue;}
    if(m===METANO){any=1;
      if(tkM[i])continue;
      const a=mat[i-1],b=mat[i+1],c=mat[i-W],d=mat[i+W];
      if((a===FOGO||b===FOGO||c===FOGO||d===FOGO||T[i]>900||ionL[i]>.05)&&rnd()<.6)detonate(i,.006*gd[i]/.67);
      continue;}
    if(!CRIT[m])continue;
    any=1;
    if(muMv[i]===T0||tkM[i])continue;
    if(m===VERMEC){if(T0&1)continue;if(critHurt(i)){critDie(i);continue;}const l=life[i];if(l<=1)setCell(i,AR,T[i]);else life[i]=l-1;continue;}
    if(critHurt(i)){critDie(i);continue;}
    if(m===VERME){if(!(T0&1))worm(i,x,y);}
    else if(m===BICHO)bicho(i,x,y);
    else firefly(i,x,y);
  }
  MS[1]=any;
  embP=nF?Math.min(.002,EMB_MAX/nF):.002; // brasas espalhadas por todo o fogo (sem viés de varredura)
}
function muReset(){MS[0]=0;muBQ=-1;MS[1]=1;}
// partículas em voo no desfazer e no arquivo salvo (lista simples, vai em JSON)
const PF=[pX,pY,pVX,pVY,pT,pM,pL,pS,pLat,pQ];
function muGet(){const n=MS[0];return PF.map(a=>Array.from(a.subarray(0,n)));}
function muSet(o){muReset();if(!Array.isArray(o)||o.length!==PF.length)return;
  const n=Math.min(PMAX,o[0].length);PF.forEach((a,q)=>{for(let k=0;k<n;k++)a[k]=o[q][k];});
  for(let k=0;k<n;k++)if(pM[k]>=NM)pM[k]=FOGO;MS[0]=n;}
// setCell de criatura/pólvora/metano reacende o passo (pintura)
{const sc=setCell;self.setCell=function(i,m,t){sc(i,m,t);if(m===POLVORA||m===METANO||m===FOGO||CRIT[m])MS[1]=1;};}
// ---- render: partículas e brilho dos vagalumes ----
const SPK=[pack(255,240,170),pack(255,190,80),pack(255,120,40),pack(200,60,20)];
function muRender(u){
  for(let k=0;k<MS[0];k++){
    const x=pX[k]|0,y=pY[k]|0;if(x<0||x>=W||y<0||y>=H)continue;const i=y*W+x;
    if(pM[k]===FOGO){const l=pL[k],c=SPK[l>40?0:l>20?1:l>8?2:3];u[i]=c;
      const tx=(pX[k]-pVX[k]*.6)|0,ty=(pY[k]-pVY[k]*.6)|0,t=ty*W+tx;if(t>=0&&t<N&&t!==i)u[t]=blend(u[t],c,.45);}
    else u[i]=pal[(pM[k]<<3)|(pS[k]&7)];
  }
  if(!MS[1])return;
  const ph=(performance.now()/600);
  for(let i=W;i<N-W;i++){if(mat[i]!==VAGALUME)continue;
    const a=.5+.5*Math.sin(ph+(i%97));if(a<.35){u[i]=pack(70,90,50);continue;}
    const c=pack(220,255,120);u[i]=c;
    for(const j of [i-1,i+1,i-W,i+W])u[j]=blend(u[j],c,.3*a);}
}
// ---- gerador de caverna ----
const LF=n=>new Float32Array(new ArrayBuffer(n*4)); // buffer local (boot.js só compartilha new X(número))
function vnoise(sd,sc){ // ruído de valor bilinear suavizado, grade sc
  const gw=Math.ceil(W/sc)+2,gh=Math.ceil(H/sc)+2,g=LF(gw*gh);
  let s=sd>>>0||1;const r=()=>{s^=s<<13;s^=s>>>17;s^=s<<5;return (s>>>0)/4294967296;};
  for(let i=0;i<g.length;i++)g[i]=r();
  const o=LF(N);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const fx=x/sc,fy=y/sc,ix=fx|0,iy=fy|0;let tx=fx-ix,ty=fy-iy;tx=tx*tx*(3-2*tx);ty=ty*ty*(3-2*ty);
    const a=g[iy*gw+ix],b=g[iy*gw+ix+1],c=g[(iy+1)*gw+ix],d=g[(iy+1)*gw+ix+1];
    o[y*W+x]=a+(b-a)*tx+(c-a)*ty+(a-b-c+d)*tx*ty;}
  return o;
}
function fbm(sd,sc,oct){const o=LF(N);let a=1,t=0;
  for(let k=0;k<oct;k++){const n=vnoise(sd+k*7919,Math.max(2,sc>>k));for(let i=0;i<N;i++)o[i]+=n[i]*a;t+=a;a*=.5;}
  for(let i=0;i<N;i++)o[i]/=t;return o;}
PRESETS.caverna=function(){
  clearAll();
  const sd=(Math.random()*4294967295)>>>0,S=W/200; // escala p/ grades maiores
  const cave=fbm(sd,Math.round(48*S),4),pk=fbm(sd^0x9e37,Math.round(30*S),3),ore=fbm(sd^0x51ed,Math.round(10*S),2);
  const top=Math.round(H*.16);
  const sol=new Uint8Array(new ArrayBuffer(N)); // 1 = sólido
  for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){const i=y*W+x;
    const surf=top+Math.round((vnoiseRow(sd,x)-.5)*H*.08);
    if(y<surf){sol[i]=0;continue;}
    const dd=(y-surf)/(H-surf),thr=.42+.04*Math.sin(dd*3); // túneis
    sol[i]=cave[i]>thr||rnd()<.04?1:0;
    if(y-surf<3)sol[i]=1;}
  for(let it=0;it<4;it++){const nx=sol.slice(); // autômato celular: suaviza
    for(let y=2;y<H-2;y++)for(let x=2;x<W-2;x++){const i=y*W+x;let c=0;
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)c+=sol[i+dy*W+dx];
      nx[i]=c>=5?1:c<=3?0:sol[i];}
    sol.set(nx);}
  const surfY=x=>top+Math.round((vnoiseRow(sd,x)-.5)*H*.08);
  for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){const i=y*W+x,sy=surfY(x),dd=(y-sy)/(H-sy);
    if(y<sy)continue;
    if(sol[i]){
      let m=dd>.62+.08*(pk[i]-.5)?BASALTO:SOLO;
      const o=ore[i];
      if(o>.78)m=dd>.5?COBRE:CHUMBO;else if(o<.14&&dd<.6)m=POLVORA;else if(o>.72&&m===SOLO)m=AREIA;
      if(y>=H-4)m=BEDROCK;
      setCell(i,m,T0A[m]+dd*40);
    }else{
      const p=pk[i];
      if(dd>.78&&p>.5)setCell(i,LAVA,1450);
      else if(dd>.35&&dd<.75&&p>.62)setCell(i,AGUA,290);
      else if(dd>.15&&dd<.5&&p<.25)setCell(i,OLEO,293);
      else if(dd<.45&&p>.52&&p<.6)setCell(i,METANO,293);
      else setCell(i,AR,293.15+dd*30);
    }}
  // grama/madeira na superfície
  for(let x=2;x<W-2;x++){const y=surfY(x),i=y*W+x;if(kind[mat[i]]!==FIX||mat[i]===BEDROCK)continue;
    if(rnd()<.05){const h=4+(rnd()*8|0);for(let k=1;k<=h;k++){const j=i-k*W;if(j>W&&mat[j]===AR)setCell(j,MADEIRA,293);}}}
  // criaturas
  let nw=0,nb=0,nf=0;
  for(let t=0;t<40000&&(nw<6*S*S||nb<14*S*S||nf<12*S*S);t++){
    const x=2+(rnd()*(W-4)|0),y=2+(rnd()*(H-6)|0),i=y*W+x,m=mat[i];
    if(m===SOLO&&nw<6*S*S&&y>top+10){setCell(i,VERME,293);nw++;}
    else if(m===AR&&mat[i+W]===SOLO&&nb<14*S*S){setCell(i,BICHO,293);nb++;}
    else if(m===AR&&y>top&&nf<12*S*S&&mat[i+W]===AR){setCell(i,VAGALUME,293);life[i]=rnd()*8|0;nf++;}
  }
  MS[1]=1;
};
function vnoiseRow(sd,x){const sc=37,ix=(x/sc)|0,t=x/sc-ix,h=k=>{let v=Math.imul((k+sd)|0,2654435761);v^=v>>>15;v=Math.imul(v,2246822519);v^=v>>>13;return (v>>>0)/4294967296;};
  const a=h(ix),b=h(ix+1),s=t*t*(3-2*t);return a+(b-a)*s;}
Object.assign(self,{muStep,muRender,muReset,muBlast,muGet,muSet});
})();
