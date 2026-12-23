'use strict';
// =====================================================================
//  MECÂNICA: peças rígidas e juntas
// =====================================================================
// Peça = conjunto rígido de células sólidas (qualquer sólido, fixo ou solto). Estado: centro de massa X,Y (m), ângulo θ,
// v (m/s), ω (rad/s); massa e inércia somadas das células (ρ·h³ cada; quadrado: I próprio = m·h²/6).
// Camadas: frente = células na grade (pressão, calor, eletricidade, magnetismo, colisão, empurram fluidos);
//          fundo  = só mecânica (massa/inércia), desenhadas atrás do gás: bielas, hastes e volantes que cruzam outras peças.
// A cada passo a peça é redesenhada na grade a partir da forma de referência: rotação por 3 cisalhamentos (Paeth —
// bijeção exata na grade: nenhuma célula some ou duplica, sem deriva) + translação inteira.
// Forças: peso; pressão P + p' (ar dinâmico) em cada face exposta a fluido — faces encostadas em sólido recebem a pressão
// média da peça (apoiada no chão não é esmagada pela atmosfera; o ar real entra pelas frestas); contato; juntas.
// Fluido no caminho vai para a célula que a peça liberou (escoa em volta dela). Sem caminho: gás funde sua massa no gás
// vizinho (compressão); líquido/pó é empurrado em cadeia até um gás; célula liberada sem fluido vizinho recebe a
// expansão do gás mais próximo. Em região selada a variação de volume é isentrópica, T·(V₁/V₂)^(γ−1) (aplicada em
// pressureStep) → o trabalho P·dV feito na peça sai da energia interna do gás. Líquido sem saída = calço hidráulico.
// Juntas por impulsos sequenciais: eixo (pivô fixo), pino (entre peças), guia (trilho reto), solda (prende 2 peças).
// ⚠️ Assumido: Δt = 0,02 s por passo (g = 0,04 célula/passo² em flyStep); profundidade = 1 célula (face = h²);
// atrito viscoso 0,005%/passo; contato e = 0,15, μ = 0,4, detectado pela grade (sem forma contínua); até 6 sub-passos.
const DT_M=.02,HA=DX*DX,MU_C=.4,E_C=.15,DAMP=.99995,MSUB=6,BFS_MAX=700,BFS_GAS=10,BETA_J=.2,JIT=12;
const bod=new Int16Array(N),mEv=new Int16Array(N),bkO=new Int16Array(N),mMark=new Uint8Array(N);
let bodies=[],joints=[],nextBid=1,grpDirty=true,groups=[],mechKey=0;
const BY=new Map();
let jMode='eixo',mLayer=0; // ferramenta Junta: eixo|pino|guia|solda|solto · Peça: camada 0 frente / 1 fundo
const isSolidM=m=>(kind[m]===FIX||kind[m]===MOV)&&!isWall(m);

// ---------- campos por célula (P troca de buffer a cada passo: montar a lista na hora) ----------
let FL=[],NF=0;
function fields(){FL=[mat,shade,life,T,tOld,pp,gd,lat,st,P,chg,ion,pvx,pvy,rA,bu,cmp,dAcc,mxA,myA,mEv];NF=FL.length;}
function copyCell(d,s){for(let f=0;f<NF;f++)FL[f][d]=FL[f][s];mv[d]=stamp;}
// diário de alterações: transação desfeita se o deslocamento falhar (calço hidráulico)
const JM=40000,jI=new Int32Array(JM),jS=new Int32Array(N);let jD=new Float64Array(JM*24),jN=0,jTx=1,jOver=false;
function jr(c){if(jS[c]===jTx)return;if(jN>=JM){jOver=true;return;}jS[c]=jTx;jI[jN]=c;const o=jN*NF;for(let f=0;f<NF;f++)jD[o+f]=FL[f][c];jN++;}
function jRollback(){for(let n=jN-1;n>=0;n--){const c=jI[n],o=n*NF;for(let f=0;f<NF;f++)FL[f][c]=jD[o+f];}jN=0;jTx++;}
function jCommit(){jN=0;jTx++;jOver=false;}

// ---------- rotação inteira bijetiva (Paeth) ----------
let pX=0,pY=0,rq=0,rt=0,rs=0;
function rotPrep(th){const h=Math.PI/2;let q=Math.round(th/h);const f=th-q*h;rq=((q%4)+4)%4;rt=Math.tan(f/2);rs=Math.sin(f);}
function rotI(u,v){let x,y;
  if(rq===0){x=u;y=v;}else if(rq===1){x=-v;y=u;}else if(rq===2){x=-u;y=-v;}else{x=v;y=-u;}
  x-=Math.round(y*rt);y+=Math.round(x*rs);x-=Math.round(y*rt);pX=x;pY=y;}

// ---------- peças ----------
function newBody(n){return {id:0,n,u:new Int16Array(n),v:new Int16Array(n),ly:new Uint8Array(n),g:new Int32Array(n).fill(-1),
  bm:new Uint8Array(n),bt:new Float32Array(n),bs:new Uint8Array(n),ml:new Float32Array(2*n),nt:new Int32Array(n),
  m:0,I:0,cx:0,cy:0,rmax:0,X:0,Y:0,th:0,vx:0,vy:0,w:0,oX:0,oY:0,oth:0,nF:0,lab:''};}
function cellMass(b,k){return rho0[b.ly[k]?b.bm[k]:mat[b.g[k]]]*VOL;}
// massa, CM, inércia; mantém a origem (célula local 0,0) parada ao mudar o CM
function massProps(b,keep){
  let m=0,sx=0,sy=0;for(let k=0;k<b.n;k++){const mk=cellMass(b,k);m+=mk;sx+=mk*b.u[k];sy+=mk*b.v[k];}
  if(!(m>0)){m=1e-3;sx=0;sy=0;}
  const cx=sx/m,cy=sy/m;let I=0,r2=0;
  for(let k=0;k<b.n;k++){const mk=cellMass(b,k),dx=(b.u[k]-cx)*DX,dy=(b.v[k]-cy)*DX,d=dx*dx+dy*dy;I+=mk*(d+DX*DX/6);if(d>r2)r2=d;}
  if(keep){const c=Math.cos(b.th),s=Math.sin(b.th),ox=b.X-(c*b.cx-s*b.cy)*DX,oy=b.Y-(s*b.cx+c*b.cy)*DX;
    const nX=ox+(c*cx-s*cy)*DX,nY=oy+(s*cx+c*cy)*DX;b.vx-=b.w*(nY-b.Y);b.vy+=b.w*(nX-b.X);b.X=nX;b.Y=nY;}
  b.m=m;b.cx=cx;b.cy=cy;b.I=Math.max(I,1e-6);b.rmax=Math.sqrt(r2)+DX;
  let nf=0;for(let k=0;k<b.n;k++)if(!b.ly[k])nf++;b.nF=nf;
}
function addBody(b){b.id=nextBid++;if(nextBid>32000)nextBid=1;bodies.push(b);BY.set(b.id,b);grpDirty=true;mechKey++;}
function delBody(b){for(let k=0;k<b.n;k++){const g=b.g[k];if(g>=0&&!b.ly[k]&&bod[g]===b.id)bod[g]=0;}
  bodies=bodies.filter(x=>x!==b);BY.delete(b.id);joints=joints.filter(j=>j.a!==b.id&&j.b!==b.id);grpDirty=true;mechKey++;}
// ponto local (células, relativo à célula de origem) → mundo (m)
function l2w(b,lx,ly){const c=Math.cos(b.th),s=Math.sin(b.th),dx=(lx-b.cx)*DX,dy=(ly-b.cy)*DX;return [b.X+c*dx-s*dy,b.Y+s*dx+c*dy];}
function w2l(b,wx,wy){const c=Math.cos(b.th),s=Math.sin(b.th),dx=wx-b.X,dy=wy-b.Y;return [(c*dx+s*dy)/DX+b.cx,(-s*dx+c*dy)/DX+b.cy];}
// alvo na grade de cada célula para a pose atual (nt); fundo → índice de desenho
function raster(b){
  rotPrep(b.th);const c=Math.cos(b.th),s=Math.sin(b.th);
  const ox=b.X-(c*b.cx-s*b.cy)*DX,oy=b.Y-(s*b.cx+c*b.cy)*DX,gx=Math.floor(ox/DX),gy=Math.floor(oy/DX);
  let same=true;
  for(let k=0;k<b.n;k++){rotI(b.u[k],b.v[k]);const x=gx+pX,y=gy+pY;
    const t=x<0||x>=W||y<0||y>=H?-1:y*W+x;b.nt[k]=t;if(!b.ly[k]&&t!==b.g[k])same=false;}
  return same;
}

// ---------- criação / desmontagem ----------
// células marcadas (pincel da ferramenta Peça) viram uma peça; peças tocadas pelo traço são incorporadas a ela
let mNoMerge=false; // cenários: cada peça nova, sem fundir com vizinhas
function mechBuild(layer){
  const recs=[],ids=new Set();let any=false;
  const lyF=typeof layer==='function'?layer:null;if(lyF)layer=0; // cenários: camada por célula
  for(let i=0;i<N;i++){if(!mMark[i])continue;any=true;if(!mNoMerge&&(layer?bkO[i]:bod[i]))ids.add(layer?bkO[i]:bod[i]);} // funde só com peças da mesma camada
  if(!any)return;
  let vx=0,vy=0,w=0,mm=0;const jw=[];
  for(const id of ids){const b=BY.get(id);if(!b)continue;
    vx+=b.vx*b.m;vy+=b.vy*b.m;mm+=b.m;if(ids.size===1)w=b.w;
    for(const j of joints){if(j.a===id)jw.push([j,'a',...l2w(b,j.la[0],j.la[1])]);if(j.b===id)jw.push([j,'b',...l2w(b,j.lb[0],j.lb[1])]);}
    rotPrep(b.th);const c=Math.cos(b.th),s=Math.sin(b.th);
    for(let k=0;k<b.n;k++){const g=b.ly[k]?b.nt[k]:b.g[k];if(g<0)continue;
      const mx=b.ml[2*k],my=b.ml[2*k+1];
      recs.push({g,ly:b.ly[k],m:b.bm[k],t:b.bt[k],s:b.bs[k],mx:c*mx-s*my,my:s*mx+c*my});}
    for(let k=0;k<b.n;k++){const g=b.g[k];if(g>=0&&!b.ly[k]&&bod[g]===id)bod[g]=0;}
    bodies=bodies.filter(x=>x!==b);BY.delete(id);
  }
  for(let i=0;i<N;i++){if(!mMark[i]||bod[i])continue;const m=mat[i];if(!isSolidM(m)||tkM[i])continue;
    if(lyF?lyF(i%W,i/W|0):layer){recs.push({g:i,ly:1,m,t:T[i],s:shade[i],mx:mxA[i],my:myA[i]});setCell(i,AR,T[i]>200&&T[i]<400?T[i]:293.15);}
    else recs.push({g:i,ly:0,m,t:0,s:0,mx:mxA[i],my:myA[i]});}
  mMark.fill(0);
  if(!recs.length){toast('Nenhum sólido no traço',true);return;}
  // origem = célula mais próxima do centroide
  let sx=0,sy=0;for(const r of recs){sx+=r.g%W;sy+=r.g/W|0;}sx/=recs.length;sy/=recs.length;
  let o=recs[0].g,bd=1e9;for(const r of recs){const d=(r.g%W-sx)**2+((r.g/W|0)-sy)**2;if(d<bd){bd=d;o=r.g;}}
  const x0=o%W,y0=o/W|0,b=newBody(recs.length);
  recs.forEach((r,k)=>{b.u[k]=r.g%W-x0;b.v[k]=(r.g/W|0)-y0;b.ly[k]=r.ly;b.bm[k]=r.ly?r.m:0;b.bt[k]=r.t;b.bs[k]=r.s;
    b.ml[2*k]=r.mx;b.ml[2*k+1]=r.my;if(r.ly){b.nt[k]=r.g;}else b.g[k]=r.g;});
  b.th=0;massProps(b,false);b.X=(x0+.5+b.cx)*DX;b.Y=(y0+.5+b.cy)*DX;
  if(mm>0){b.vx=vx/mm;b.vy=vy/mm;b.w=w;}
  addBody(b);
  for(let k=0;k<b.n;k++)if(!b.ly[k])bod[b.g[k]]=b.id;
  for(const [j,s,wx,wy] of jw){const l=w2l(b,wx,wy);if(s==='a'){j.a=b.id;j.la=l;}else{j.b=b.id;j.lb=l;}}
  joints=joints.filter(j=>BY.has(j.a)&&(!j.b||BY.has(j.b))&&j.a!==j.b);
  for(const j of joints){if(j.t==='guia'&&j.a===b.id)j.th0=b.th;if(j.t==='solda'&&(j.a===b.id||j.b===b.id))j.ref=BY.get(j.a).th-BY.get(j.b).th;}
  mechRefresh();
  toast('Peça: '+b.n+' células · '+fmtKg(b.m)+(b.n-b.nF?' ('+(b.n-b.nF)+' no fundo)':''));
}
// desmonta as peças tocadas: células da frente ficam soltas na grade; as do fundo voltam onde houver gás
function mechUnbuild(){
  const ids=new Set();for(let i=0;i<N;i++)if(mMark[i]){if(bod[i])ids.add(bod[i]);else if(bkO[i])ids.add(bkO[i]);}
  mMark.fill(0);
  for(const id of ids){const b=BY.get(id);if(!b)continue;rotPrep(b.th);const c=Math.cos(b.th),s=Math.sin(b.th);
    for(let k=0;k<b.n;k++){if(!b.ly[k])continue;const g=b.nt[k];if(g<0||kind[mat[g]]!==GAS||bod[g])continue;
      setCell(g,b.bm[k],b.bt[k]);shade[g]=b.bs[k];const mx=b.ml[2*k],my=b.ml[2*k+1];mxA[g]=c*mx-s*my;myA[g]=s*mx+c*my;}
    delBody(b);}
  mechRefresh();
}
function fmtKg(m){return m>=1000?(m/1000).toFixed(m>=1e4?0:1)+' t':m.toFixed(0)+' kg';}

// ---------- grupos (peças ligadas por juntas entre si) ----------
function mechGroups(){
  if(!grpDirty)return;grpDirty=false;
  const par=new Map();for(const b of bodies)par.set(b.id,b.id);
  const f=a=>{while(par.get(a)!==a){par.set(a,par.get(par.get(a)));a=par.get(a);}return a;};
  for(const j of joints)if(j.b&&par.has(j.a)&&par.has(j.b))par.set(f(j.a),f(j.b));
  const gm=new Map();for(const b of bodies){const r=f(b.id);if(!gm.has(r))gm.set(r,[]);gm.get(r).push(b);}
  groups=[...gm.values()];
  for(const G of groups)G.worldJ=joints.some(j=>(j.t==='eixo'||j.t==='guia')&&G.some(b=>b.id===j.a));
  for(const j of joints){j.A=BY.get(j.a);j.B=j.b?BY.get(j.b):null;}
}

// ---------- sincronia com a grade: células que mudaram de estado se soltam ----------
function syncBody(b){
  let lost=0;const c=Math.cos(b.th),s=Math.sin(b.th);
  for(let k=0;k<b.n;k++){if(b.ly[k])continue;const g=b.g[k];
    if(g<0||bod[g]!==b.id||!isSolidM(mat[g])){b.g[k]=-2;lost++;if(g>=0&&bod[g]===b.id)bod[g]=0;continue;}
    const mx=mxA[g],my=myA[g];b.ml[2*k]=c*mx+s*my;b.ml[2*k+1]=-s*mx+c*my;} // M local (ímã invertido/desmagnetizado na grade)
  if(!lost)return true;
  const keep=[];for(let k=0;k<b.n;k++)if(b.g[k]!==-2)keep.push(k);
  if(!keep.length){delBody(b);return false;}
  const nb=newBody(keep.length);
  keep.forEach((k,q)=>{nb.u[q]=b.u[k];nb.v[q]=b.v[k];nb.ly[q]=b.ly[k];nb.g[q]=b.g[k];nb.bm[q]=b.bm[k];nb.bt[q]=b.bt[k];nb.bs[q]=b.bs[k];
    nb.ml[2*q]=b.ml[2*k];nb.ml[2*q+1]=b.ml[2*k+1];nb.nt[q]=b.nt[k];});
  for(const key of ['u','v','ly','g','bm','bt','bs','ml','nt','n'])b[key]=nb[key];
  massProps(b,true);mechKey++;
  return true;
}

// células restantes → pedaços conexos (vizinhança 4 na forma local); maior fica em b, demais viram peças novas
function subBody(b,ks){const nb=newBody(ks.length);
  ks.forEach((k,q)=>{nb.u[q]=b.u[k];nb.v[q]=b.v[k];nb.ly[q]=b.ly[k];nb.g[q]=b.g[k];nb.bm[q]=b.bm[k];nb.bt[q]=b.bt[k];nb.bs[q]=b.bs[k];
    nb.ml[2*q]=b.ml[2*k];nb.ml[2*q+1]=b.ml[2*k+1];nb.nt[q]=b.nt[k];});return nb;}
function mechSplit(b,keep){
  const key=(u,v)=>(u+32768)*65536+(v+32768),at=new Map();for(const k of keep)at.set(key(b.u[k],b.v[k]),k);
  const seen=new Set(),comps=[];
  for(const k0 of keep){if(seen.has(k0))continue;const c=[k0];seen.add(k0);
    for(let q=0;q<c.length;q++){const k=c[q];for(const [du,dv] of [[1,0],[-1,0],[0,1],[0,-1]]){const n=at.get(key(b.u[k]+du,b.v[k]+dv));
      if(n!==undefined&&!seen.has(n)){seen.add(n);c.push(n);}}}
    comps.push(c);}
  comps.sort((x,y)=>y.length-x.length);
  const old={X:b.X,Y:b.Y,th:b.th,cx:b.cx,cy:b.cy,vx:b.vx,vy:b.vy,w:b.w};
  const o2w=(lx,ly)=>{const c=Math.cos(old.th),s=Math.sin(old.th),dx=(lx-old.cx)*DX,dy=(ly-old.cy)*DX;return [old.X+c*dx-s*dy,old.Y+s*dx+c*dy];};
  const parts=comps.map((c,i)=>{const nb=subBody(b,c);if(i===0){for(const k of ['u','v','ly','g','bm','bt','bs','ml','nt','n'])b[k]=nb[k];massProps(b,true);return b;}
    massProps(nb,false);nb.th=old.th;[nb.X,nb.Y]=o2w(nb.cx,nb.cy);nb.vx=old.vx-old.w*(nb.Y-old.Y);nb.vy=old.vy+old.w*(nb.X-old.X);nb.w=old.w;
    nb.oX=nb.X;nb.oY=nb.Y;nb.oth=nb.th;nb.lab=b.lab;addBody(nb);for(let k=0;k<nb.n;k++)if(!nb.ly[k]&&nb.g[k]>=0)bod[nb.g[k]]=nb.id;return nb;});
  mechKey++;if(parts.length<2)return;
  // junta vai para o pedaço com célula mais perto do seu ponto (coords locais compartilhadas)
  const near=(l)=>{let best=parts[0],bd=1e18;for(const p of parts)for(let k=0;k<p.n;k++){const d=(p.u[k]-l[0])**2+(p.v[k]-l[1])**2;if(d<bd){bd=d;best=p;}}return best;};
  for(const j of joints){if(j.a===b.id&&j.la&&j.t!=='guia'){const p=near(j.la);j.a=p.id;}
    else if(j.a===b.id&&j.t==='guia'){j.la=[b.cx,b.cy];}
    if(j.b===b.id&&j.lb){const p=near(j.lb);j.b=p.id;}}
}
// borracha: tira juntas e células de peças (frente e fundo) sob o pincel
function mechErase(cx,cy,r){
  if(!bodies.length&&!joints.length)return;
  const r2=r*r+r*.8,in_=t=>{if(t<0)return false;const dx=t%W-cx,dy=(t/W|0)-cy;return dx*dx+dy*dy<=r2;};
  const wx=(cx+.5)*DX,wy=(cy+.5)*DX,R=(r+1.5)*DX,nj=joints.length;
  joints=joints.filter(j=>{const p=jPoint(j);return Math.hypot(p[0]-wx,p[1]-wy)>R;});
  let ch=joints.length<nj;
  for(const b of [...bodies]){let hit=false;
    for(let k=0;k<b.n;k++){const t=b.ly[k]?b.nt[k]:b.g[k];if(!in_(t))continue;hit=true;
      if(!b.ly[k]&&bod[t]===b.id){bod[t]=0;setCell(t,AR,293.15);}b.g[k]=-2;}
    if(!hit)continue;ch=true;
    const keep=[];for(let k=0;k<b.n;k++)if(b.g[k]!==-2)keep.push(k);
    if(!keep.length){delBody(b);continue;}
    mechSplit(b,keep);}
  if(ch)mechRefresh();
}

// ---------- forças ----------
const NBO=[-1,1,-W,W],NBX=[1,-1,0,0],NBY=[0,0,1,-1]; // vizinho j = i+NBO[d]; força da face aponta de j para i
function bodyForces(b,out){
  let fx=0,fy=b.m*G0*gm,tq=0,ps=0,pn=0,cnx=0,cny=0,ctq=0;
  for(let k=0;k<b.n;k++){if(b.ly[k])continue;const i=b.g[k],x=i%W,y=i/W|0,rx=(x+.5)*DX-b.X,ry=(y+.5)*DX-b.Y;
    for(let d=0;d<4;d++){const j=i+NBO[d];if(bod[j]===b.id)continue;
      const nx=NBX[d],ny=NBY[d],qx=rx-nx*DX*.5,qy=ry-ny*DX*.5,t=qx*ny-qy*nx;
      if(!bod[j]&&kind[mat[j]]!==FIX&&!tkM[j]){const p=(P[j]>0?P[j]:PATM)+ap[AF[j]];const f=p*HA;fx+=f*nx;fy+=f*ny;tq+=f*t;ps+=p;pn++;}
      else{cnx+=nx;cny+=ny;ctq+=t;}}}
  if(pn){const f=ps/pn*HA;fx+=f*cnx;fy+=f*cny;tq+=f*ctq;}
  b.pP=fx*b.vx+(fy-b.m*G0*gm)*b.vy+tq*b.w; // potência que o fluido entrega à peça (W)
  if(b.eFx!==undefined){fx+=b.eFx;fy+=b.eFy;tq+=b.eT;} // indução (gerador)
  out[0]=fx;out[1]=fy;out[2]=tq;
}

// ---------- juntas ----------
// j: {t:'eixo'|'pino'|'guia'|'solda', a, b, la:[lx,ly] (células locais de A), lb, wx,wy (m), ux,uy, th0, x0,y0, ref}
function jArm(b,l){const c=Math.cos(b.th),s=Math.sin(b.th),dx=(l[0]-b.cx)*DX,dy=(l[1]-b.cy)*DX;return [c*dx-s*dy,s*dx+c*dy];}
function solve2(k11,k12,k22,bx,by){const d=k11*k22-k12*k12;if(!(Math.abs(d)>1e-30))return [0,0];return [(k22*bx-k12*by)/d,(k11*by-k12*bx)/d];}
function jVel(j,h,bias){
  const A=j.A;if(!A)return;const ia=1/A.m,iia=1/A.I,bf=bias?BETA_J/h:0;
  if(j.t==='eixo'){const [rx,ry]=jArm(A,j.la);
    const vx=A.vx-A.w*ry,vy=A.vy+A.w*rx,cx=A.X+rx-j.wx,cy=A.Y+ry-j.wy;
    const [px,py]=solve2(ia+iia*ry*ry,-iia*rx*ry,ia+iia*rx*rx,-(vx+bf*cx),-(vy+bf*cy));
    A.vx+=ia*px;A.vy+=ia*py;A.w+=iia*(rx*py-ry*px);return;}
  if(j.t==='guia'){const nx=-j.uy,ny=j.ux,[rx,ry]=jArm(A,j.la);
    A.w+=-(A.w+bf*(A.th-j.th0));
    const vn=A.vx*nx+A.vy*ny,cn=(A.X+rx-j.x0)*nx+(A.Y+ry-j.y0)*ny,l=-(vn+bf*cn);A.vx+=l*nx;A.vy+=l*ny;return;}
  const B=j.B;if(!B)return;const ib=1/B.m,iib=1/B.I;
  const [ax,ay]=jArm(A,j.la),[bx,by]=jArm(B,j.lb);
  if(j.t==='solda'){const l=-(A.w-B.w+bf*(A.th-B.th-j.ref))/(iia+iib);A.w+=iia*l;B.w-=iib*l;}
  const vx=A.vx-A.w*ay-B.vx+B.w*by,vy=A.vy+A.w*ax-B.vy-B.w*bx,cx=A.X+ax-B.X-bx,cy=A.Y+ay-B.Y-by;
  const [px,py]=solve2(ia+ib+iia*ay*ay+iib*by*by,-iia*ax*ay-iib*bx*by,ia+ib+iia*ax*ax+iib*bx*bx,-(vx+bf*cx),-(vy+bf*cy));
  A.vx+=ia*px;A.vy+=ia*py;A.w+=iia*(ax*py-ay*px);B.vx-=ib*px;B.vy-=ib*py;B.w-=iib*(bx*py-by*px);
}
// correção de posição: pinos/soldas por Gauss-Seidel não linear; eixos e guias são projetados exatamente
function jPos(js){
  for(let it=0;it<6;it++){
    for(const j of js){if(j.t!=='pino'&&j.t!=='solda')continue;const A=j.A,B=j.B;if(!A||!B)continue;
      const ia=1/A.m,iia=1/A.I,ib=1/B.m,iib=1/B.I;
      if(j.t==='solda'){const l=-(A.th-B.th-j.ref)/(iia+iib);A.th+=iia*l;B.th-=iib*l;}
      const [ax,ay]=jArm(A,j.la),[bx,by]=jArm(B,j.lb),cx=A.X+ax-B.X-bx,cy=A.Y+ay-B.Y-by;
      const [px,py]=solve2(ia+ib+iia*ay*ay+iib*by*by,-iia*ax*ay-iib*bx*by,ia+ib+iia*ax*ax+iib*bx*bx,-cx,-cy);
      A.X+=ia*px;A.Y+=ia*py;A.th+=iia*(ax*py-ay*px);B.X-=ib*px;B.Y-=ib*py;B.th-=iib*(bx*py-by*px);}
    for(const j of js)jSnap(j);
  }
}
function jSnap(j){const A=j.A;if(!A)return;
  if(j.t==='eixo'){const [rx,ry]=jArm(A,j.la);A.X=j.wx-rx;A.Y=j.wy-ry;}
  else if(j.t==='guia'){A.th=j.th0;const [rx,ry]=jArm(A,j.la),d=(A.X+rx-j.x0)*j.ux+(A.Y+ry-j.y0)*j.uy;A.X=j.x0+d*j.ux-rx;A.Y=j.y0+d*j.uy-ry;}}

// ---------- contato ----------
function contact(b,cx,cy,nx,ny){
  const rx=cx-b.X,ry=cy-b.Y,im=1/b.m,iI=1/b.I;
  let vx=b.vx-b.w*ry,vy=b.vy+b.w*rx;const vn=vx*nx+vy*ny;
  if(vn<0){const rn=rx*ny-ry*nx,jn=-(1+E_C)*vn/(im+rn*rn*iI);
    b.vx+=im*jn*nx;b.vy+=im*jn*ny;b.w+=iI*jn*rn;
    vx=b.vx-b.w*ry;vy=b.vy+b.w*rx;const tx=-ny,ty=nx,vt=vx*tx+vy*ty,rt=rx*ty-ry*tx;
    let jt=-vt/(im+rt*rt*iI);const mx=MU_C*jn;if(jt>mx)jt=mx;else if(jt<-mx)jt=-mx;
    b.vx+=im*jt*tx;b.vy+=im*jt*ty;b.w+=iI*jt*rt;}
  else{b.vx*=.5;b.vy*=.5;b.w*=.5;} // sobreposição só por arredondamento da rotação: amortece
}

// ---------- deslocamento de fluidos ----------
const bQ=new Int32Array(N),bP=new Int32Array(N),bSn=new Int32Array(N),mkT=new Int32Array(N),hlS=new Int32Array(N),hlF=new Uint8Array(N);
let bStamp=1,tS=1;
const isHole=c=>hlS[c]===tS&&!hlF[c];
let noHole=false,passT=false; // noHole: buracos ainda vazios não são caminho · passT: bolsão fechado pela peça atravessa alvos
function pass(c){const x=c%W,y=c/W|0;if(x<1||x>W-2||y<1||y>H-2)return false;
  if((mkT[c]===tS&&!passT)||bod[c]||tkM[c])return false;if(hlS[c]===tS)return hlF[c]||!noHole;return kind[mat[c]]!==FIX;}
// BFS a partir de s; devolve [alvo] conforme modo: 1 = buraco (até lim), 2 = 1º gás ≠ s, 3 = 2º gás (≠ g1)
let bfG1=-1,bfG2=-1,bfH=-1;
function mBfs(s,lim,wantG2){
  bStamp++;let h=0,t=0;bQ[t++]=s;bSn[s]=bStamp;bP[s]=-1;bfG1=-1;bfG2=-1;bfH=-1;
  while(h<t&&t<BFS_MAX){const c=bQ[h++];
    for(let d=0;d<4;d++){const n=c+NBO[d];if(bSn[n]===bStamp||!pass(n))continue;bSn[n]=bStamp;bP[n]=c;bQ[t++]=n;
      if(mkT[n]===tS)continue;
      if(isHole(n)){bfH=n;return;}
      if(kind[mat[n]]===GAS){if(bfG1<0)bfG1=n;else if(bfG2<0&&wantG2)bfG2=n;}
      if(t>lim&&bfG1>=0&&(!wantG2||bfG2>=0))return;}}
}
// conteúdo de s anda uma célula pelo caminho até e (e recebe o penúltimo; s fica livre)
function chain(s,e){const path=[];for(let c=e;c!==-1;c=bP[c])path.push(c); // e … s
  for(let q=0;q<path.length-1;q++){jr(path[q]);copyCell(path[q],path[q+1]);}}
// conteúdo flui para s vindo de e (s recebe o 2º do caminho … e fica livre)
function pull(s,e){const path=[];for(let c=e;c!==-1;c=bP[c])path.push(c);path.reverse(); // s … e
  for(let q=0;q<path.length-1;q++){jr(path[q]);copyCell(path[q],path[q+1]);}}
function gasMerge(s,d){jr(d);const ms=mat[s],md=mat[d],Cs=gd[s]*cpgA[ms],Cd=gd[d]*cpgA[md];
  if(Cs+Cd>0)T[d]=(Cs*T[s]+Cd*T[d])/(Cs+Cd);gd[d]+=gd[s];chg[d]+=chg[s];mEv[d]+=1+mEv[s];}
function gasSplitTo(s,h){jr(h);copyCell(h,s);mEv[h]=0;pvx[h]=0;pvy[h]=0;} // conteúdo de s salta para o buraco h
function gasSplit(g,h){jr(g);jr(h);copyCell(h,g);gd[g]*=.5;gd[h]=gd[g];chg[g]*=.5;chg[h]=chg[g];mEv[h]=0;mEv[g]--;
  life[h]=life[g];lat[h]=0;pvx[h]=0;pvy[h]=0;}
// célula-alvo t ocupada por fluido: tira o conteúdo do caminho
function displace(t){
  const gas=kind[mat[t]]===GAS;
  mBfs(t,gas?BFS_GAS:BFS_MAX,!gas);
  if(bfH>=0){chain(t,bfH);hlF[bfH]=1;return true;}
  if(gas){if(bfG1<0)mBfs(t,BFS_MAX,false);if(bfH>=0){chain(t,bfH);hlF[bfH]=1;return true;}
    if(bfG1<0){passT=true;mBfs(t,BFS_MAX,false);passT=false;if(bfH>=0){hlF[bfH]=1;gasSplitTo(t,bfH);return true;}} // bolsão fechado pela peça: massa vai para fora
    if(bfG1<0)return false;gasMerge(t,bfG1);return true;}
  if(bfG1<0||bfG2<0)return false;
  gasMerge(bfG1,bfG2);chain(t,bfG1);return true;
}
// buraco deixado pela peça e não ocupado: gás vizinho se expande; senão puxa líquido em cadeia até um gás; senão vácuo
function fillHole(h,last){
  noHole=true;
  let best=-1,env=false;for(let d=0;d<4;d++){const n=h+NBO[d];if(!pass(n))continue;env=true;if(kind[mat[n]]===GAS&&(best<0||gd[n]>gd[best]))best=n;}
  if(best>=0){hlF[h]=1;gasSplit(best,h);noHole=false;return true;}
  if(!env&&!last){noHole=false;return false;} // só buracos em volta: espera os de fora
  mBfs(h,BFS_MAX,false);noHole=false;hlF[h]=1;
  if(bfG1>=0){const g=bfG1,pre=bP[g];pull(h,pre);gasSplit(g,pre);return true;}
  jr(h);let tn=0,nn=0;for(let d=0;d<4;d++){const n=h+NBO[d];if(!bod[n]){tn+=T[n];nn++;}}
  const t=nn?tn/nn:293.15;setCell(h,AR,t);gd[h]=1e-4;mEv[h]=-1;return true;
}

// ---------- redesenho de um grupo na grade ----------
let lfD=new Float64Array(4096*24);
let fail=null; // {b,k,t,hard}
function commitGroup(G){
  tS++;let same=true;
  for(const b of G)if(!raster(b))same=false;
  if(same)return true;
  // conflitos duros: borda, sólido do mundo, outra peça, duas células do grupo no mesmo lugar → contato
  // (todas as células em conflito: centroide e normal média da superfície do obstáculo)
  let hc=null;
  for(const b of G){let n=0,sx=0,sy=0,nx=0,ny=0;
    for(let k=0;k<b.n;k++){if(b.ly[k])continue;const t=b.nt[k];
      const x=t<0?-1:t%W,y=t<0?-1:t/W|0;
      if(t<0||x<1||x>W-2||y<1||y>H-2||mkT[t]===tS||(bod[t]&&!G.some(q=>q.id===bod[t]))||(!bod[t]&&kind[mat[t]]===FIX)||tkM[t]){
        n++;const g=b.g[k],tx=t<0?g%W:x,ty=t<0?g/W|0:y;sx+=tx;sy+=ty;
        let ax=0,ay=0;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const xx=tx+dx,yy=ty+dy;
          const ob=xx<1||xx>W-2||yy<1||yy>H-2||((bod[yy*W+xx]&&!G.some(q=>q.id===bod[yy*W+xx]))||(!bod[yy*W+xx]&&kind[mat[yy*W+xx]]===FIX));if(!ob){ax+=dx;ay+=dy;}}
        if(!ax&&!ay){ax=(g%W)-tx;ay=(g/W|0)-ty;}
        const l=Math.hypot(ax,ay);if(l>0){nx+=ax/l;ny+=ay/l;}continue;}
      mkT[t]=tS;}
    if(n){(hc||(hc=[])).push({b,cx:(sx/n+.5)*DX,cy:(sy/n+.5)*DX,nx,ny});}}
  if(hc){fail={hard:true,list:hc};return false;}
  // levanta as células das peças (estado guardado) e marca buracos
  let nT=0;for(const b of G)nT+=b.nF;
  if(lfD.length<nT*NF)lfD=new Float64Array(nT*NF*2);
  let o=0;
  for(const b of G)for(let k=0;k<b.n;k++){if(b.ly[k])continue;const g=b.g[k];for(let f=0;f<NF;f++)lfD[o+f]=FL[f][g];o+=NF;}
  for(const b of G)for(let k=0;k<b.n;k++){if(b.ly[k])continue;const g=b.g[k];bod[g]=0;if(mkT[g]!==tS){hlS[g]=tS;hlF[g]=0;}}
  // desloca o fluido que está onde a peça vai entrar
  let ok=true;
  for(const b of G){for(let k=0;k<b.n&&ok;k++){if(b.ly[k])continue;const t=b.nt[k];if(hlS[t]===tS||bodOld(G,t))continue;
      if(!displace(t)||jOver){ok=false;const g=b.g[k],tx=t%W,ty=t/W|0;
        fail={hard:false,list:[{b,cx:(tx+.5)*DX,cy:(ty+.5)*DX,nx:(g%W)-tx,ny:(g/W|0)-ty}]};}}if(!ok)break;}
  if(!ok){jRollback();for(const b of G)for(let k=0;k<b.n;k++)if(!b.ly[k])bod[b.g[k]]=b.id;tS++;return false;}
  // assenta as células nas novas posições
  o=0;
  for(const b of G){const c=Math.cos(b.th),s=Math.sin(b.th);
    for(let k=0;k<b.n;k++){if(b.ly[k])continue;const t=b.nt[k];for(let f=0;f<NF;f++)FL[f][t]=lfD[o+f];o+=NF;
      const mx=b.ml[2*k],my=b.ml[2*k+1];mxA[t]=c*mx-s*my;myA[t]=s*mx+c*my;pvx[t]=0;pvy[t]=0;mEv[t]=0;mv[t]=stamp;
      hlF[t]=1;bod[t]=b.id;b.g[k]=t;}}
  // preenche buracos restantes (de fora para dentro)
  for(let pass2=0;pass2<10;pass2++){let left=0,done=0;
    for(let q=0;q<oldN;q++){const g=oldL[q];if(hlS[g]!==tS||hlF[g]||bod[g])continue;if(fillHole(g,pass2===9))done++;else left++;}
    if(!left)break;if(!done&&pass2<8)pass2=8;}
  jCommit();
  return true;
}
// lista das células antigas do grupo (para saber o que era peça e preencher buracos)
let oldL=new Int32Array(4096),oldN=0;const oldS=new Int32Array(N);let oldT=1;
function bodOld(G,t){return oldS[t]===oldT;}
function markOld(G){oldT++;oldN=0;let n=0;for(const b of G)n+=b.nF;if(oldL.length<n)oldL=new Int32Array(n*2);
  for(const b of G)for(let k=0;k<b.n;k++){if(b.ly[k])continue;const g=b.g[k];oldS[g]=oldT;oldL[oldN++]=g;}}

// ---------- passo ----------
const fTmp=[0,0,0];
function mechStep(){
  if(!bodies.length)return;
  fields();
  for(const b of bodies.slice())syncBody(b);
  if(!bodies.length){mechRefresh();return;}
  mechGroups();
  for(const b of bodies)b.th=wrapA(b.th);
  let smax=0;for(const b of bodies){const s=(Math.hypot(b.vx,b.vy)+Math.abs(b.w)*b.rmax)*DT_M/DX;if(s>smax)smax=s;}
  if(smax>MSUB*.8){const f=MSUB*.8/smax;for(const b of bodies){b.vx*=f;b.vy*=f;b.w*=f;}smax=MSUB*.8;}
  const ns=Math.max(1,Math.ceil(smax/.8)),h=DT_M/ns;
  for(let sub=0;sub<ns;sub++){
    for(const b of bodies){bodyForces(b,fTmp);b.vx+=h*fTmp[0]/b.m;b.vy+=h*fTmp[1]/b.m;b.w+=h*fTmp[2]/b.I;}
    for(let it=0;it<JIT;it++)for(const j of joints)jVel(j,h,true);
    const dmp=Math.pow(DAMP,h/DT_M);
    for(const b of bodies){b.oX=b.X;b.oY=b.Y;b.oth=b.th;b.vx*=dmp;b.vy*=dmp;b.w*=dmp;b.X+=b.vx*h;b.Y+=b.vy*h;b.th+=b.w*h;}
    jPos(joints);
    for(const G of groups){
      markOld(G);fail=null;if(commitGroup(G))continue;
      const f=fail;let ok=false,px=0,py=0;
      if(f&&f.list){
        for(const c of f.list){const l=Math.hypot(c.nx,c.ny);
          if(l>0){c.nx/=l;c.ny/=l;contact(c.b,c.cx,c.cy,c.nx,c.ny);px+=c.nx;py+=c.ny;}else{c.b.vx*=.5;c.b.vy*=.5;c.b.w*=.5;}}
        for(let it=0;it<JIT;it++)for(const j of joints)if(G.includes(j.A))jVel(j,h,false);
        // sobreposição criada pela rotação (peça girando sobre a quina): desencaixa 1 célula na normal
        const l=Math.hypot(px,py);
        if(f.hard&&l>0&&!G.worldJ&&G.some(q=>Math.abs(q.th-q.oth)*q.rmax>.15*DX)){px/=l;py/=l;
          for(const q of G){q.X+=px*DX;q.Y+=py*DX;}markOld(G);fail=null;ok=commitGroup(G);
          if(!ok)for(const q of G){q.X-=px*DX;q.Y-=py*DX;}}}
      if(!ok){for(const b of G){b.X=b.oX;b.Y=b.oY;b.th=b.oth;}markOld(G);commitGroup(G);}
    }
  }
  mechMeter();
  // fundo: índice de desenho e dono (para seleção/desenho)
  bkO.fill(0);
  for(const b of bodies){raster(b);for(let k=0;k<b.n;k++)if(b.ly[k]&&b.nt[k]>=0)bkO[b.nt[k]]=b.id;}
}
function wrapA(a){const p=2*Math.PI;if(a>1e4||a<-1e4)a%=p;return a;}
function mechRefresh(){bkO.fill(0);for(const b of bodies){raster(b);for(let k=0;k<b.n;k++)if(b.ly[k]&&b.nt[k]>=0)bkO[b.nt[k]]=b.id;}grpDirty=true;mechGroups();}

// ---------- juntas pela ferramenta ----------
// peças sob o ponto: frente antes do fundo, depois as mais próximas
function bodiesAt(x,y,r){const s=new Map();for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){const xx=x+dx,yy=y+dy;if(xx<0||xx>=W||yy<0||yy>=H)continue;
  const i=yy*W+xx,d=dx*dx+dy*dy;for(const [id,l] of [[bod[i],0],[bkO[i],1]]){if(!id)continue;const k=l*100+d;if(!s.has(id)||s.get(id)>k)s.set(id,k);}}
  return [...s].sort((a,b)=>a[1]-b[1]).map(e=>BY.get(e[0])).filter(Boolean);}
let jDrag=null;
function mechJointDown(x,y){
  const wx=(x+.5)*DX,wy=(y+.5)*DX;
  if(jMode==='solto'){const n=joints.length;joints=joints.filter(j=>{const p=jPoint(j);return Math.hypot(p[0]-wx,p[1]-wy)>2.5*DX;});
    grpDirty=true;mechGroups();toast(n>joints.length?'Junta removida':'Nenhuma junta aqui',n===joints.length);return;}
  let bs=bodiesAt(x,y,0);if(bs.length<2)bs=bodiesAt(x,y,1);if(bs.length<2&&jMode!=='eixo'&&jMode!=='guia')bs=bodiesAt(x,y,2);
  if(!bs.length){toast('Clique sobre uma peça (ferramenta Peça cria)',true);return;}
  if(jMode==='eixo'){const b=bs[0];joints.push({t:'eixo',a:b.id,b:0,la:w2l(b,wx,wy),wx,wy});toast('Eixo · '+fmtKg(b.m));}
  else if(jMode==='pino'||jMode==='solda'){if(bs.length<2){toast((jMode==='pino'?'Pino':'Solda')+' liga 2 peças: clique onde elas se encostam',true);return;}
    const [A,B]=bs;joints.push({t:jMode,a:A.id,b:B.id,la:w2l(A,wx,wy),lb:w2l(B,wx,wy),ref:A.th-B.th});
    toast((jMode==='pino'?'Pino':'Solda')+' entre 2 peças');}
  else if(jMode==='guia'){jDrag={b:bs[0],x,y};return;}
  grpDirty=true;mechGroups();
}
function mechJointUp(x,y){ // guia: direção do arraste
  if(!jDrag)return;const {b,x:x0,y:y0}=jDrag;jDrag=null;if(!BY.has(b.id))return;
  let dx=x-x0,dy=y-y0;if(Math.hypot(dx,dy)<2){dx=1;dy=0;}
  const a=Math.round(Math.atan2(dy,dx)/(Math.PI/4))*(Math.PI/4); // 8 direções: translação exata na grade
  const ux=Math.round(Math.cos(a)*1e9)/1e9,uy=Math.round(Math.sin(a)*1e9)/1e9;
  joints.push({t:'guia',a:b.id,b:0,ux,uy,th0:b.th,x0:b.X,y0:b.Y,la:[b.cx,b.cy]}); // linha pelo CM atual
  grpDirty=true;mechGroups();toast('Guia: '+['→','↘','↓','↙','←','↖','↑','↗'][((Math.round(a/(Math.PI/4))%8)+8)%8]);
}
function jPoint(j){const A=BY.get(j.a);if(j.t==='eixo')return [j.wx,j.wy];if(!A)return [0,0];return l2w(A,j.la[0],j.la[1]);}

// ---------- desenho ----------
function mechRender(u){
  if(!bodies.length)return;
  for(const b of bodies)for(let k=0;k<b.n;k++){if(!b.ly[k])continue;const g=b.nt[k];if(g<0||kind[mat[g]]!==GAS)continue;
    u[g]=blend(u[g],dim(pal[(b.bm[k]<<3)|(b.bs[k]&7)],.78),.92);}
}
function mechOverlay(oc,sx,sy,d){
  if(!bodies.length&&!markAny)return;
  if(markAny){oc.fillStyle=mLayer?'rgba(255,190,90,.35)':'rgba(76,195,255,.35)';
    for(let i=0;i<N;i++)if(mMark[i])oc.fillRect((i%W)*sx,(i/W|0)*sy,sx,sy);}
  const showAll=tool===MECHT||tool===JNTT||tool2===MECHT||tool2===JNTT;
  for(const j of joints){const [wx,wy]=jPoint(j),x=wx/DX*sx,y=wy/DX*sy;
    oc.lineWidth=1.5*d;oc.strokeStyle='rgba(0,0,0,.7)';oc.fillStyle='#ffd166';
    if(j.t==='eixo'){oc.beginPath();oc.arc(x,y,4*d,0,6.2832);oc.fillStyle='#e6eaf2';oc.fill();oc.stroke();oc.beginPath();oc.arc(x,y,1.5*d,0,6.2832);oc.fillStyle='#222';oc.fill();}
    else if(j.t==='pino'){oc.beginPath();oc.arc(x,y,3*d,0,6.2832);oc.fill();oc.stroke();}
    else if(j.t==='solda'){oc.strokeStyle='#ff6b4a';oc.lineWidth=2*d;oc.beginPath();oc.moveTo(x-3*d,y-3*d);oc.lineTo(x+3*d,y+3*d);oc.moveTo(x+3*d,y-3*d);oc.lineTo(x-3*d,y+3*d);oc.stroke();}
    else if(j.t==='guia'&&showAll){const A=j.A;if(!A)continue;const L=A.rmax/DX+6;oc.strokeStyle='rgba(76,195,255,.6)';oc.setLineDash([5*d,4*d]);oc.lineWidth=1.2*d;
      oc.beginPath();oc.moveTo((A.X/DX-j.ux*L)*sx,(A.Y/DX-j.uy*L)*sy);oc.lineTo((A.X/DX+j.ux*L)*sx,(A.Y/DX+j.uy*L)*sy);oc.stroke();oc.setLineDash([]);}
  }
  if(showAll)for(const b of bodies){const x=b.X/DX*sx,y=b.Y/DX*sy;oc.strokeStyle='rgba(255,255,255,.55)';oc.lineWidth=1*d;
    oc.beginPath();oc.moveTo(x-3*d,y);oc.lineTo(x+3*d,y);oc.moveTo(x,y-3*d);oc.lineTo(x,y+3*d);oc.stroke();}
  mechIndicator(oc,sx,sy,d);
  if(jDrag&&curX>=0){oc.strokeStyle='rgba(76,195,255,.9)';oc.lineWidth=2*d;oc.beginPath();oc.moveTo((jDrag.x+.5)*sx,(jDrag.y+.5)*sy);oc.lineTo((curX+.5)*sx,(curY+.5)*sy);oc.stroke();}
}
let markAny=false;
function mechPaint(cx,cy){const r=brush,r2=r*r+r*.8;markAny=true;
  for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){if(!brushSq&&dx*dx+dy*dy>r2)continue;const x=cx+dx,y=cy+dy;if(x<1||x>W-2||y<1||y>H-2)continue;mMark[y*W+x]=1;}}
function mechEndStroke(unbuild){if(!markAny)return;markAny=false;if(unbuild)mechUnbuild();else mechBuild(mLayer);}

// ---------- leitura (inspetor / status) ----------
function bodyAtCell(i){const id=bod[i]||bkO[i];return id?BY.get(id):null;}
function mechReadout(i){const b=bodyAtCell(i);if(!b)return '';
  const v=Math.hypot(b.vx,b.vy),js=joints.filter(j=>j.a===b.id||j.b===b.id);
  let h=kv('peça',(bod[i]?'frente':'fundo')+' · '+b.n+' células')+kv('massa',fmtKg(b.m))+kv('v',v.toFixed(2)+' m/s');
  if(Math.abs(b.w)>1e-3||js.some(j=>j.t==='eixo'))h+=kv('rotação',(b.w*60/(2*Math.PI)).toFixed(1)+' rpm');
  if(js.length)h+=kv('juntas',js.map(j=>j.t).join(', '));
  return h;}
// medidores (média móvel ~2 s): fluido → peças (trabalho P·dV no pistão) e elétrica gerada (fem·I nas bobinas)
let pFlu=0,pEle=0;
function mechMeter(){
  let f=0;for(const b of bodies)if(b.pP)f+=b.pP;let e=0;if(genOn)for(const C of coils)if(C.emf&&C.I)e+=C.emf*C.I;
  const a=.01;pFlu+=(f-pFlu)*a;pEle+=(e-pEle)*a; // fem·I = potência entregue ao circuito
  if(genRefs&&BY.has(genRefs.pis.id)){const p=genRefs.pis;ind.push(p.X/DX,P[100*W+64],P[100*W+97]);if(ind.length>3*360)ind.splice(0,3);}
}
const ind=[];
const fmtW=w=>Math.abs(w)>=1e3?(w/1e3).toFixed(Math.abs(w)>=1e4?0:1)+' kW':w.toFixed(0)+' W';
function mechStats(){if(!bodies.length)return '';
  let best=null;for(const j of joints)if(j.t==='eixo'&&j.A&&(!best||j.A.I>best.I))best=j.A;
  return '<span>peças <b>'+bodies.length+'</b></span>'+(best?'<span>eixo <b>'+(best.w*60/(2*Math.PI)).toFixed(0)+'</b> rpm</span>':'')+
    (Math.abs(pFlu)>1?'<span>fluido→peças <b>'+fmtW(pFlu)+'</b></span>':'')+(Math.abs(pEle)>1?'<span>elétrica <b>'+fmtW(pEle)+'</b></span>':'');}
// diagrama indicador (P × posição do pistão) no canto: área do laço = trabalho por ciclo; compara com Carnot
let indShow=false;
function mechIndicator(oc,sx,sy,d){
  if(!indShow||!genRefs||ind.length<30||!BY.has(genRefs.pis.id))return;
  const X0=118*sx,Y0=2*sy,Wd=76*sx,Hd=43*sy;
  let xmin=1e9,xmax=-1e9,pmax=2e5;for(let k=0;k<ind.length;k+=3){const x=ind[k];if(x<xmin)xmin=x;if(x>xmax)xmax=x;pmax=Math.max(pmax,ind[k+1],ind[k+2]);}
  if(xmax-xmin<1)return;pmax*=1.1;
  oc.fillStyle='rgba(10,14,22,.82)';oc.fillRect(X0,Y0,Wd,Hd);oc.strokeStyle='rgba(255,255,255,.25)';oc.lineWidth=1*d;oc.strokeRect(X0,Y0,Wd,Hd);
  const m=8*d,px=x=>X0+m+(x-xmin)/(xmax-xmin)*(Wd-2*m),py=p=>Y0+Hd-m-p/pmax*(Hd-2*m-10*d);
  oc.strokeStyle='rgba(255,255,255,.18)';oc.beginPath();oc.moveTo(X0+m,py(PATM));oc.lineTo(X0+Wd-m,py(PATM));oc.stroke();
  for(const [o,col] of [[1,'#4cc3ff'],[2,'#ff9f43']]){oc.strokeStyle=col;oc.lineWidth=1.4*d;oc.beginPath();
    for(let k=0;k<ind.length;k+=3){const X=px(ind[k]),Y=py(ind[k+o]);k?oc.lineTo(X,Y):oc.moveTo(X,Y);}oc.stroke();}
  const pb=P[125*W+30]>0?P[125*W+30]:PATM,Th=tb(hiT[AGUA],hiLm[AGUA],hiCap[AGUA],pb),eta=1-293.15/Th;
  oc.fillStyle='#e6eaf2';oc.font=(9*d)+'px system-ui,sans-serif';oc.textBaseline='top';
  oc.fillText('Indicador: P × curso  ',X0+m,Y0+3*d);
  oc.fillStyle='#4cc3ff';oc.fillText('■ lado esq.',X0+m+Wd*.42,Y0+3*d);oc.fillStyle='#ff9f43';oc.fillText('■ lado dir.',X0+m+Wd*.68,Y0+3*d);
  oc.fillStyle='rgba(230,234,242,.8)';oc.textBaseline='bottom';
  oc.fillText('caldeira '+(pb/1e5).toFixed(1)+' bar · '+(Th-273.15).toFixed(0)+' °C · Carnot máx '+(eta*100).toFixed(0)+'%',X0+m,Y0+Hd-1*d);
}

// ---------- estado (desfazer / salvar) ----------
function mechGet(){return {nextBid,gen:genRefs?{vol:genRefs.vol.id,pis:genRefs.pis.id,val:genRefs.val.id}:null,bodies:bodies.map(b=>({id:b.id,n:b.n,u:Array.from(b.u),v:Array.from(b.v),ly:Array.from(b.ly),g:Array.from(b.g),bm:Array.from(b.bm),
  bt:Array.from(b.bt),bs:Array.from(b.bs),ml:Array.from(b.ml),X:b.X,Y:b.Y,th:b.th,vx:b.vx,vy:b.vy,w:b.w})),
  joints:joints.map(j=>{const o={};for(const k in j)if(k!=='A'&&k!=='B')o[k]=Array.isArray(j[k])?j[k].slice():j[k];return o;})};}
function mechSet(s){
  genRefs=null;ind.length=0;pFlu=0;pEle=0;
  bodies=[];joints=[];BY.clear();bod.fill(0);bkO.fill(0);mMark.fill(0);markAny=false;jDrag=null;mEv.fill(0);
  if(s&&s.bodies){nextBid=s.nextBid||1;
    for(const o of s.bodies){const b=newBody(o.n);b.id=o.id;b.u.set(o.u);b.v.set(o.v);b.ly.set(o.ly);b.g.set(o.g);b.bm.set(o.bm);b.bt.set(o.bt);b.bs.set(o.bs);b.ml.set(o.ml);
      b.th=o.th;massProps(b,false);b.X=o.X;b.Y=o.Y;b.vx=o.vx;b.vy=o.vy;b.w=o.w;bodies.push(b);BY.set(b.id,b);
      for(let k=0;k<b.n;k++)if(!b.ly[k]&&b.g[k]>=0)bod[b.g[k]]=b.id;}
    joints=(s.joints||[]).map(j=>Object.assign({},j));
    if(s.gen&&BY.has(s.gen.pis))genRefs={vol:BY.get(s.gen.vol),pis:BY.get(s.gen.pis),val:BY.get(s.gen.val)};}
  mechRefresh();
}
function mechReset(){mechSet(null);}

// ---------- painel ----------
{const sl=document.getElementById('sLayer'),sj=document.getElementById('sJoint');
  sl.onclick=e=>{const b=e.target.closest('button');if(!b)return;mLayer=+b.dataset.l;sl.querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===b));selectTool(MECHT);};
  sj.onclick=e=>{const b=e.target.closest('button');if(!b)return;jMode=b.dataset.j;sj.querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===b));selectTool(JNTT);};
  const si=document.getElementById('sInd'),indSet=()=>si.querySelectorAll('button').forEach(x=>x.classList.toggle('on',(x.dataset.v==='1')===indShow));indSet();
  si.onclick=e=>{const b=e.target.closest('button');if(!b)return;indShow=b.dataset.v==='1';indSet();};}

// =====================================================================
//  GERADOR: indução de Faraday entre ímãs das peças e bobinas (⊙/⊗)
// =====================================================================
// Fluxo concatenado da bobina: Λ = Σ_seções s·n·ℓ·A_z(r), s = +1 em ⊗ (mesmo sinal de Iz = ±n·I em em.js).
// A_z de cada célula de ímã (dipolo de coluna, o mesmo de buildKernels): A_z = (2k/h)·(m × r)_z / r², m = M·h³.
// Posição e momento vêm da pose contínua da peça (não da célula na grade) → Λ(θ) suave, sem degrau de rasterização.
// fem = −dΛ/dt = −∇Λ·q̇ (q = X, Y, θ de cada peça) entra em série no ramo da bobina: I = G·(Va − Vb + fem).
// Freio (lei de Lenz) por conservação de energia: força generalizada na peça = I·∇Λ → P_mec = −fem·I.
// ⚠️ Assumido: ℓ = h (fatia de 10 cm, a mesma profundidade das massas); bobinas paradas (só os ímãs das peças
// induzem); sem autoindutância (L·dI/dt) e sem o ferro induzido no fluxo; ímã parado não induz.
const GEN_L=DX,GEN_S2=(.5*DX)*(.5*DX);
let genOn=false,genUse=false;
function genEmf(dt){
  genOn=false;
  for(const b of bodies){b.eFx=0;b.eFy=0;b.eT=0;}
  if(!coils.length||!bodies.length)return;
  // ímãs nas peças (posição e momento no mundo)
  const mg=[];
  for(const b of bodies){const c=Math.cos(b.th),s=Math.sin(b.th);let any=false;
    for(let k=0;k<b.n;k++){const m=b.ly[k]?b.bm[k]:(b.g[k]>=0?mat[b.g[k]]:-1);if(m!==IMA)continue;
      const lx=b.ml[2*k],ly=b.ml[2*k+1];if(!lx&&!ly)continue;
      const [px,py]=l2w(b,b.u[k],b.v[k]);mg.push(b,px,py,(c*lx-s*ly)*VOL,(s*lx+c*ly)*VOL);any=true;}
    if(any&&(b.vx||b.vy||b.w))genOn=true;}
  for(const C of coils){C.emf=0;C.gb=null;}
  if(!mg.length)return;
  const K=2e-7/DX; // 2k/h, k = μ0/4π
  for(const C of coils){if(!C.G)continue;
    const gm=new Map();
    for(const i of C.cells){const sg=(mat[i]===ESPX?1:-1)*ESP_N*GEN_L*K,cx=(i%W+.5)*DX,cy=((i/W|0)+.5)*DX;
      for(let q=0;q<mg.length;q+=5){const b=mg[q],px=mg[q+1],py=mg[q+2],mx=mg[q+3],my=mg[q+4];
        const rx=cx-px,ry=cy-py,D=rx*rx+ry*ry+GEN_S2,num=mx*ry-my*rx,iD=1/D,f2=2*num*iD*iD;
        const dAx=-my*iD-f2*rx,dAy=mx*iD-f2*ry; // ∂A/∂r
        const ax=px-b.X,ay=py-b.Y;               // braço do CM ao ímã
        let g=gm.get(b);if(!g){g=[0,0,0];gm.set(b,g);}
        // ∂A/∂p = −∂A/∂r; ∂p/∂θ = (−ay, ax); ∂m/∂θ = (−my, mx)
        g[0]-=sg*dAx;g[1]-=sg*dAy;g[2]+=sg*(-(dAx*-ay+dAy*ax)+(-my*ry-mx*rx)*iD);}}
    let dL=0;const gb=[];for(const [b,g] of gm){dL+=g[0]*b.vx+g[1]*b.vy+g[2]*b.w;gb.push(b,g[0],g[1],g[2]);}
    C.emf=-dL;C.gb=gb;if(gb.length)genOn=true;}
}
// terminais com fem: corpo condutor não pode ser equipotencial rígido (a fem cria diferença de potencial no laço)
function genUnfloat(){if(!genOn)return;const lab=labA[0],ord=ordA[0];
  for(const C of coils){if(!C.emf)continue;for(const t of [C.tA,C.tB]){const c=lab[t];if(c<0||!cFl[c])continue;cFl[c]=0;
    for(let k=cS[0][c];k<cE[0][c];k++)flt[ord[k]]=0;}}}
// fem como fonte no sistema implícito: q_a −= G·dt·fem, q_b += G·dt·fem durante a solução
function genChg(sg,dt){if(!genOn)return;for(const C of coils){if(!C.emf||!C.G)continue;const d=sg*C.G*dt*C.emf;
  if(!fixV[C.tA])chg[C.tA]-=d;if(!fixV[C.tB])chg[C.tB]+=d;}genUse=sg>0?false:true;}
// força de Lenz nas peças: F = I·∇Λ
function genForce(){for(const C of coils){if(!C.gb||!C.I)continue;const I=C.I,g=C.gb;
  for(let q=0;q<g.length;q+=4){const b=g[q];b.eFx+=I*g[q+1];b.eFy+=I*g[q+2];b.eT+=I*g[q+3];}}
  genUse=false;}

// =====================================================================
//  CENÁRIO: máquina a vapor de duplo efeito com gerador
// =====================================================================
// caldeira (resistência no fundo) → tubo → caixa de vapor com válvula de pistão (admissão interna: vapor entra entre
// os dois êmbolos, escape pelas pontas) → janelas para as duas pontas do cilindro → pistão + haste (guia) → cruzeta
// → biela (fundo) → manivela no volante (eixo); excêntrico no volante → barra do excêntrico (fundo) → haste da válvula.
// Volante leva um ímã: passa por uma bobina ligada a uma carga de nicromo (gerador).
function mkBody(f,layer){for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++)if(f(x-PX,y-PY)&&!bod[y*W+x])mMark[y*W+x]=1;mNoMerge=true;mechBuild(typeof layer==='function'?(x,y)=>layer(x-PX,y-PY):layer);mNoMerge=false;return bodies[bodies.length-1];}
function jAdd(t,A,B,cx,cy){const wx=(cx+PX)*DX,wy=(cy+PY)*DX;
  if(t==='eixo')joints.push({t,a:A.id,b:0,la:w2l(A,wx,wy),wx,wy});
  else joints.push({t,a:A.id,b:B.id,la:w2l(A,wx,wy),lb:w2l(B,wx,wy),ref:A.th-B.th});grpDirty=true;}
function jGuia(A,ux,uy){joints.push({t:'guia',a:A.id,b:0,ux,uy,th0:A.th,x0:A.X,y0:A.Y,la:[A.cx,A.cy]});grpDirty=true;}
function lineCells(x0,y0,x1,y1,th,f){const n=Math.ceil(Math.hypot(x1-x0,y1-y0)*2);
  for(let k=0;k<=n;k++){const t=k/n,x=x0+(x1-x0)*t,y=y0+(y1-y0)*t;for(let dy=0;dy<th;dy++)for(let dx=0;dx<th;dx++)f(Math.floor(x-th/2+.5)+dx,Math.floor(y-th/2+.5)+dy);}}
let ECC_A=-Math.PI/3; // ângulo do excêntrico em relação à manivela (avanço 30° além dos 90°)
PRESETS.steam=function(){
  clearAll();setLid(false);
  const at=(x,y)=>(y+PY)*W+x+PX; // célula a partir da coordenada do cenário (sim.js: PX, PY)
  const B=(x0,y0,x1,y1,m,t)=>rectM(x0,y0,x1,y1,m,t);
  // --- caldeira ---
  B(8,118,46,197,ACO);B(10,120,44,195,VAPOR,373.15);B(10,133,44,192,AGUA,372);B(10,193,44,195,RESIST);
  // válvula de segurança: furo de 2 células no teto + bloco de aço (754 kg) numa guia vertical → abre a ~3,7 bar acima da atmosfera
  B(36,118,37,119,VAPOR,373.15);
  // --- tubo de vapor: sobe, vai à direita, desce na caixa de vapor ---
  B(24,74,27,119,ACO);B(24,74,83,78,ACO);B(79,74,83,84,ACO);
  B(21,80,23,114,RESIST);B(28,80,30,114,RESIST);  // superaquecedor: aquece o vapor no tubo (menos condensação no cilindro)
  B(25,76,26,121,VAPOR,373.15);B(25,76,81,77,VAPOR,373.15);B(80,76,81,84,VAPOR,373.15);
  // --- caixa de vapor (bore y85..89, x52..110) e bloco até o cilindro ---
  B(50,83,112,93,ACO);B(52,85,110,89,AR);B(80,83,81,84,VAPOR,373.15);
  B(53,83,54,84,AR);B(107,83,108,84,AR);           // escapes nas pontas → atmosfera
  // --- cilindro (bore y96..109, x62..99) ---
  B(60,94,101,111,ACO);B(62,96,99,109,AR);
  B(60,112,101,112,RESIST);                       // camisa quente (Watt): fundo aquecido reevapora o condensado
  B(63,90,65,95,AR);B(96,90,98,95,AR);             // janelas P1 (ponta esquerda) e P2 (ponta direita)
  // --- volante com ímã (centro 165,103; r 15) ---
  const FX=165,FY=103,FR=15,CR=10,ER=4;
  const inF=(x,y)=>(x+.5-FX)**2+(y+.5-FY)**2<=FR*FR;
  // biela e barra do excêntrico vão para o fundo antes do volante ser pintado
  B(124,102,FX-CR,103,ACO);const biela=mkBody((x,y)=>x>=124&&x<=FX-CR&&y>=102&&y<=103,1);
  const ea=Math.PI+ECC_A,ex=FX+ER*Math.cos(ea),ey=FY+ER*Math.sin(ea);
  const vd=Math.round(ER*Math.cos(ea)); // válvula já deslocada pelo excêntrico (centro = excêntrico na vertical)
  const ecs=new Set();lineCells(120.5+vd,87.5,ex,ey,2,(x,y)=>{ecs.add(at(x,y));});
  for(const i of ecs)if(kind[mat[i]]===GAS)setCell(i,ACO,T0A[ACO]);
  const ecc=mkBody((x,y)=>ecs.has(at(x,y))&&mat[at(x,y)]===ACO,1);
  // --- bomba de alimentação (repõe a água que sai como vapor) ---
  // êmbolo preso à haste do pistão (curso 20); válvula = 3º êmbolo na haste da válvula de distribuição (90° defasada):
  // pistão indo à direita (câmara cresce, aspira) → câmara ligada ao tanque; voltando → ligada à caldeira.
  // A bomba é uma ilha: não encosta na caixa de vapor nem no cilindro (só as hastes, no fundo, cruzam o vão) — em 2D um
  // cano da caixa até a caldeira fecharia, junto com o tubo de vapor, a região de um dos escapes.
  B(120,48,192,66,ACO);B(122,48,190,64,AR);B(122,52,190,64,AGUA,293.15);        // tanque aberto em cima (reabastecer pintando água)
  B(115,84,128,90,ACO);B(116,87,127,87,AR);                                     // caixa da válvula da bomba (1 linha)
  B(125,67,127,83,ACO);B(126,65,126,86,AR);B(122,87,127,87,AGUA,293.15);B(126,65,126,86,AGUA,293.15); // tanque → metade direita
  B(14,69,118,71,ACO);B(14,69,16,117,ACO);B(116,69,118,83,ACO);                 // recalque: metade esquerda → sobe → caldeira por cima
  B(15,70,117,70,AR);B(15,70,15,119,AR);B(117,70,117,86,AR);
  B(119,91,124,95,ACO);B(103,96,124,98,ACO);B(103,99,139,101,ACO);B(104,100,139,100,AR); // janela → câmara; cilindro da bomba (aberto à direita = respiro)
  B(121,88,122,97,AGUA,293.15);B(104,97,122,97,AGUA,293.15);B(104,98,104,100,AGUA,293.15);B(105,100,105,100,AGUA,293.15);
  for(let y=FY-FR;y<=FY+FR;y++)for(let x=FX-FR;x<=FX+FR;x++)if(inF(x,y))setCell(at(x,y),ACO,T0A[ACO]);
  magRect(FX-2,FY-FR+2,FX+1,FY+FR-3,1);
  const vol=mkBody(inF,0);
  // pistão + haste (corpo único)
  // hastes no fundo: em 2D uma haste na frente cortaria o cilindro/caixa em 2 metades; o fundo atravessa a parede (gaxeta)
  // (células da haste dentro da parede ficam de fora: a peça não precisa ser contínua)
  const rodS=new Set();for(let y=102;y<=103;y++)for(let x=72;x<=123;x++)if(kind[mat[at(x,y)]]===GAS)rodS.add(at(x,y)); // não fura paredes/tubos
  const pisF=(x,y)=>(x>=68&&x<=71&&y>=96&&y<=109)||(y===100&&x>=106&&x<=108),rodF=(x,y)=>rodS.has(at(x,y)); // + êmbolo da bomba
  B(68,96,71,109,ACO);B(106,100,108,100,ACO);for(const i of rodS)setCell(i,ACO,T0A[ACO]);
  const pis=mkBody((x,y)=>pisF(x,y)||rodF(x,y),(x,y)=>rodF(x,y)?1:0);
  // válvula: 2 êmbolos + ligação + haste
  const landF=(x,y)=>(y>=85&&y<=89&&((x>=63+vd&&x<=65+vd)||(x>=96+vd&&x<=98+vd)))||(y===87&&x===123+vd);
  const stS=new Set();for(let x=66+vd;x<=122+vd;x++)if(kind[mat[at(x,87)]]===GAS&&!landF(x,87))stS.add(at(x,87)); // haste não fura paredes
  const stemF=(x,y)=>stS.has(at(x,y));
  B(63+vd,85,65+vd,89,ACO);B(96+vd,85,98+vd,89,ACO);B(123+vd,87,123+vd,87,ACO);for(const i of stS)setCell(i,ACO,T0A[ACO]);
  const val=mkBody((x,y)=>landF(x,y)||stemF(x,y),(x,y)=>stemF(x,y)?1:0);
  // juntas
  jAdd('eixo',vol,null,vol.X/DX-PX,vol.Y/DX-PY);
  jAdd('pino',biela,vol,FX-CR,FY);jAdd('pino',biela,pis,124,FY);
  jAdd('pino',ecc,vol,ex,ey);jAdd('pino',ecc,val,120.5+vd,87.5);
  jGuia(pis,1,0);jGuia(val,1,0);
  B(33,106,40,117,ACO);const seg=mkBody((x,y)=>x>=33&&x<=40&&y>=106&&y<=117,0);jGuia(seg,0,1);
  mechGroups();mechRefresh();
  // --- gerador: bobina sob o volante + carga de nicromo ---
  B(153,121,160,121,ESPX);B(170,121,177,121,ESPO);
  B(152,121,152,140,COBRE);B(152,140,160,141,COBRE);B(161,140,169,141,NICROMO);B(170,140,178,141,COBRE);B(178,121,178,139,COBRE);
  // caldeira já em pressão (partida a quente): vapor saturado a ~3 bar em todo o espaço ligado a ela; metal pré-aquecido
  const PS=3e5,TS=tb(hiT[AGUA],hiLm[AGUA],hiCap[AGUA],PS)-.5;
  const seen=new Uint8Array(N),q=[at(30,125)];seen[q[0]]=1;let open=false;
  for(let h=0;h<q.length;h++){const i=q[h];if(i<2*W)open=true;
    for(const j of [i-1,i+1,i-W,i+W]){if(seen[j]||bod[j]||kind[mat[j]]!==GAS)continue;seen[j]=1;q.push(j);}}
  if(!open)for(const i of q){setCell(i,VAPOR,TS+1);P[i]=PS;pp[i]=PS;gd[i]=PS*molar[VAPOR]/(RG*T[i]);}
  for(let i=0;i<N;i++){const x=i%W-PX,y=(i/W|0)-PY;
    if(mat[i]===AGUA&&x<50){T[i]=TS;tOld[i]=TS;P[i]=PS;pp[i]=PS;}
    else if(mat[i]===ACO&&!bod[i]&&x>=8&&x<=112&&y>=74&&y<=197){T[i]=TS-10;tOld[i]=T[i];}}
  for(const b of bodies)for(let k=0;k<b.n;k++){if(b.ly[k])b.bt[k]=TS-10;else{T[b.g[k]]=TS-10;tOld[b.g[k]]=TS-10;}}
  vol.w=.8; // empurrão de partida (o volante para no ponto morto)
  genRefs={vol,pis,val};
};
let genRefs=null;
