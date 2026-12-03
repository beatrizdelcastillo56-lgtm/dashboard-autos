/* Lógica analítica del dashboard (original), alimentada desde Supabase */
(function(){
function parseDelim(text){
  text=text.replace(/^﻿/,'');
  const first=text.slice(0,text.indexOf('\n')>0?text.indexOf('\n'):text.length);
  const cands=[';',',','\t','|'];let dl=',',best=-1;
  for(const c of cands){const k=first.split(c).length;if(k>best){best=k;dl=c}}
  const rows=[];let row=[],f='',q=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(q){if(ch==='"'){if(text[i+1]==='"'){f+='"';i++}else q=false}else f+=ch}
    else if(ch==='"')q=true;
    else if(ch===dl){row.push(f);f=''}
    else if(ch==='\n'){row.push(f);rows.push(row);row=[];f=''}
    else if(ch!=='\r')f+=ch;
  }
  if(f!==''||row.length){row.push(f);rows.push(row)}
  return rows;
}

const $=id=>document.getElementById(id);
const fmt=n=>Math.round(n).toLocaleString('en-US');
const p1=x=>(x*100).toFixed(1).replace(/\.0$/,'');
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const FUELS=['Diesel','Petrol','Hybrid','Electric','Other'],TRANS=['Semi-Auto','Automatic','Manual'];
const FL={Diesel:'Diésel',Petrol:'Gasolina',Hybrid:'Híbrido',Electric:'Eléctrico',Other:'Otro'};
const TL={'Semi-Auto':'Semiautomática',Automatic:'Automática',Manual:'Manual'};
const SEG=m=>/^X\d/.test(m)?'suv':/^(M\d|i\d|Z\d|[678] Series)/.test(m)?'prem':'sed';
const SL={sed:'Sedán/hatch',suv:'SUV',prem:'Premium'};
const med=a=>{if(!a.length)return 0;const s=Float64Array.from(a).sort(),h=s.length>>1;return s.length%2?s[h]:(s[h-1]+s[h])/2};
let D,R,N,mseg,YRS,tot,Cf,SY=2025,fs='all',ff='all',ft='all';
function fit(){
 const ymax=Math.max(...R.y),y0=ymax-7,cnt=new Map();for(let i=0;i<N;i++)cnt.set(R.m[i],(cnt.get(R.m[i])||0)+1);
 const refM=[...cnt].sort((a,b)=>b[1]-a[1])[0][0];
 const mList=D.models.map((_,i)=>i).filter(i=>i!==refM&&cnt.has(i));
 const fUse=[1,2,3,4].filter(f=>R.f.some(x=>x===f)),tUse=[0,2].filter(t=>R.t.some(x=>x===t));
 const P=4+mList.length+fUse.length+tUse.length,mPos=new Map(mList.map((m,j)=>[m,4+j]));
 const XtX=Array.from({length:P},()=>new Float64Array(P)),Xty=new Float64Array(P),rows=[];
 const vec=i=>{const v=new Map([[0,1],[1,SY-R.y[i]],[2,R.k[i]/1e4],[3,R.e[i]]]);if(mPos.has(R.m[i]))v.set(mPos.get(R.m[i]),1);const fj=fUse.indexOf(R.f[i]);if(fj>=0)v.set(4+mList.length+fj,1);const tj=tUse.indexOf(R.t[i]);if(tj>=0)v.set(4+mList.length+fUse.length+tj,1);return[...v]};
 for(let i=0;i<N;i++){if(R.y[i]<y0||!(R.p[i]>0))continue;const v=vec(i),ly=Math.log(R.p[i]);rows.push([v,ly]);for(const[a,x]of v){Xty[a]+=x*ly;for(const[b,z]of v)XtX[a][b]+=x*z}}
 for(let a=0;a<P;a++)XtX[a][a]+=1e-6;
 const A=XtX.map((r,i)=>[...r,Xty[i]]);
 for(let c=0;c<P;c++){let pv=c;for(let r=c+1;r<P;r++)if(Math.abs(A[r][c])>Math.abs(A[pv][c]))pv=r;[A[c],A[pv]]=[A[pv],A[c]];const d=A[c][c]||1e-12;for(let r=0;r<P;r++){if(r===c)continue;const f=A[r][c]/d;if(f)for(let k=c;k<=P;k++)A[r][k]-=f*A[c][k]}}
 const b=A.map((r,i)=>r[P]/(r[i]||1e-12));
 let ss=0,st=0;const my=rows.reduce((a,r)=>a+r[1],0)/rows.length;for(const[v,ly]of rows){let pr=0;for(const[a,x]of v)pr+=b[a]*x;ss+=(ly-pr)**2;st+=(ly-my)**2}
 const model=D.models.map((_,i)=>mPos.has(i)?b[mPos.get(i)]:0),fuel=[0,0,0,0,0],tr=[0,0,0];
 fUse.forEach((f,j)=>fuel[f]=b[4+mList.length+j]);tUse.forEach((t,j)=>tr[t]=b[4+mList.length+fUse.length+j]);
 const sd=Math.sqrt(ss/Math.max(rows.length-P,1));
 Cf={c:b[0],age:b[1],mil:b[2],eng:b[3],model,fuel,tr,sd,r2:1-ss/st,n:rows.length,y0,manualOk:tUse.includes(2),hybOk:fUse.includes(2)};
}
function setData(raw){
 D=raw;SY=raw.anio||SY;R=raw.rows;N=R.p.length;mseg=D.models.map(SEG);tot=R.p.reduce((a,b)=>a+b,0);
 const ymax=Math.max(...R.y);YRS=[];for(let y=ymax-7;y<=ymax;y++)YRS.push(y);
 D.eng=D.models.map((_,m)=>med(R.e.filter((e,i)=>R.m[i]===m&&e>0))||2);
 D.yr=D.models.map((_,m)=>{const ys=R.y.filter((y,i)=>R.m[i]===m).sort((a,b)=>a-b);return[ys[Math.floor(ys.length*.05)]||ymax,ys[ys.length-1]||ymax]});
 fit();fs='all';ff='all';ft='all';
 for(const o of $('fseg').children)o.setAttribute('aria-pressed',o.dataset.s==='all');$('ffuel').value='all';$('ftr').value='all';
 renderTop();update();initTas();inv();renderMeth();
}
function shareBy(y,arr,k){let n=0,c=0;for(let i=0;i<N;i++)if(R.y[i]===y&&arr[i]>=0){n++;if(arr[i]===k)c++}return n>=15?c/n:null}
const firstLast=(arr,k)=>{const v=YRS.map(y=>shareBy(y,arr,k)).filter(x=>x!=null);return v.length?[v.slice(0,3).reduce((a,b)=>a+b,0)/Math.min(3,v.length),v[v.length-1]]:[0,0]};
function renderTop(){
 const loss=1-Math.exp(Cf.age),ml=1-Math.exp(Cf.mil),t25=tot/N,t26=t25*Math.exp(Cf.age),Y1=SY+1;
 const bmw=D.models.filter(m=>/Series|^X\d|^M\d|^i\d|^Z\d/.test(m)).length/D.models.length>0.8;
 const [dO,dN]=firstLast(R.f,0),[mO,mN]=firstLast(R.t,2);
 const segU=k=>{let u=0,r=0;for(let i=0;i<N;i++)if(mseg[R.m[i]]===k){u++;r+=R.p[i]}return[u/N,r/tot]};
 const [su,sr]=segU('suv'),[pu,pr]=segU('prem'),pN=(()=>{const y=YRS[YRS.length-1];let n=0,c=0;for(let i=0;i<N;i++)if(R.y[i]===y){n++;if(mseg[R.m[i]]==='prem')c++}return n?c/n:0})();
 const yc=new Map();for(const y of R.y)yc.set(y,(yc.get(y)||0)+1);let bw=[0,0];for(const y of yc.keys()){const s=[0,1,2,3].reduce((a,k)=>a+(yc.get(y+k)||0),0);if(s>bw[1])bw=[y,s]}
 const dirs=[];if(dN<dO-0.1)dirs.push('gasolina');if(sr>su+0.02)dirs.push('SUV');if(mN<mO-0.1)dirs.push('caja automática');
 $('h1').textContent=`${bmw?'Un BMW usado':'Un auto usado'} pierde ~${Math.round(loss*100)}% de su valor por año: ${Y1} exige rotar más rápido${dirs.length?' y girar hacia '+(dirs.length>1?dirs.slice(0,-1).join(', ')+' y '+dirs[dirs.length-1]:dirs[0]):''}`;
 $('src').textContent=`Base: ${fmt(N)} autos vendidos en ${SY}${D.dup?` (se quitaron ${fmt(D.dup)} registros duplicados)`:''}. Fuente: ${D.src}. Montos en libras esterlinas (GBP). Las tendencias se leen por año de fabricación.`;
 const dsh=R.f.filter(x=>x===0).length/N;
 const K=[[fmt(N),'autos vendidos'],[(tot/1e6).toFixed(1)+' M','ingresos totales'],[fmt(t25),`ticket promedio ${SY}`],['~'+fmt(t26),`ticket ${Y1} con la misma mezcla`],[Math.round(dsh*100)+'%','de las ventas son diésel']];
 $('kpis').innerHTML=K.map(k=>`<div class="kpi"><b>${esc(k[0])}</b><span>${esc(k[1])}</span></div>`).join('');
 $('hpred').textContent=`Cinco predicciones para el plan ${Y1}`;$('hexp').textContent=`Explorar las ventas ${SY}`;
 const hyb=Math.exp(Cf.fuel[2])-1,man=Math.exp(Cf.tr[2])-1;
 const P=[
  ['Precio',`Un mismo auto valdrá ~${Math.round(loss*100)}% menos`,`Cada año de antigüedad resta ${p1(loss)}% y cada 10,000 millas, ${p1(ml)}%. Con la misma mezcla, el ticket promedio bajaría de ~${fmt(t25)} a ~${fmt(t26)}.`,`Rotar el stock en menos de 90 días y comprar con precios ${Y1}.`],
  ['Combustible',dN<dO?'El diésel cede terreno a gasolina e híbridos':'El diésel mantiene su peso',`El diésel pasa de ${Math.round(dO*100)}% de las ventas en autos de ${YRS[0]}–${YRS[2]} a ${Math.round(dN*100)}% en los de ${YRS[7]}.${Cf.hybOk?` Los híbridos se venden con ${hyb>=0?'+':'−'}${Math.abs(Math.round(hyb*100))}% frente a uno equivalente.`:''}`,dN<dO?'Comprar más gasolina e híbridos; diésel antiguo solo con descuento.':'Mantener la oferta diésel y vigilar la mezcla cada trimestre.'],
  ['Transmisión',mN<mO?'La caja manual será cada vez más difícil de vender':'La caja manual mantiene su demanda',`Pasa de ${Math.round(mO*100)}% de las ventas en autos de ${YRS[0]}–${YRS[2]} a ${Math.round(mN*100)}% en los de ${YRS[7]}${Cf.manualOk?`, y vale ${Math.abs(Math.round(man*100))}% ${man<0?'menos':'más'} que un auto equivalente automático`:''}.`,mN<mO?'Fijar un tope de manuales en stock y priorizar la semiautomática.':'Mantener la mezcla actual de transmisiones.'],
  ['Mezcla',sr>su?'SUV y premium ganan peso en el ingreso':'Los sedanes siguen generando el ingreso',`Los SUV son ${Math.round(su*100)}% de las unidades y ${Math.round(sr*100)}% de los ingresos; los premium llegan a ${Math.round(pN*100)}% en autos de ${YRS[7]}.`,sr>su?'Más espacio y presupuesto para SUV, con financiamiento.':'Priorizar Series 1 a 5 en compras y exhibición.'],
  ['Operaciones',`Una ola de autos de ${Y1-bw[0]-3} a ${Y1-bw[0]} años en el taller`,`El ${Math.round(bw[1]/N*100)}% de lo vendido son autos de ${bw[0]} a ${bw[0]+3}. En ${Y1} necesitarán más reacondicionamiento y repuestos.`,'Ampliar capacidad de taller y ofrecer garantía extendida.']];
 $('preds').innerHTML=P.map(x=>`<div class="pred"><span class="pn">${esc(x[0])}</span><h3>${esc(x[1])}</h3><p>${esc(x[2])}</p><p class="act">${esc(x[3])}</p></div>`).join('');
}
$('fseg').innerHTML=[['all','Todos'],['sed','Sedán/hatch'],['suv','SUV'],['prem','Premium']].map(s=>`<button type="button" id="seg-${s[0]}" data-s="${s[0]}" aria-pressed="${s[0]==='all'}">${s[1]}</button>`).join('');
$('ffuel').innerHTML='<option value="all">Todos</option>'+FUELS.slice(0,3).map((f,i)=>`<option value="${i}">${FL[f]}</option>`).join('');
$('ftr').innerHTML='<option value="all">Todas</option>'+TRANS.map((t,i)=>`<option value="${i}">${TL[t]}</option>`).join('');
function idx(){const o=[];for(let i=0;i<N;i++){if(fs!=='all'&&mseg[R.m[i]]!==fs)continue;if(ff!=='all'&&R.f[i]!==+ff)continue;if(ft!=='all'&&R.t[i]!==+ft)continue;o.push(i)}return o}
function bars(el,rows){const mx=Math.max(1,...rows.map(r=>r[1]));$(el).innerHTML=rows.map(r=>`<div class="row" title="${esc(r[2]||'')}"><span class="lab">${esc(r[0])}</span><div><div class="bar" style="width:${r[1]/mx*100}%"></div></div><span class="v">${r[1]?fmt(r[1]):'—'}</span></div>`).join('')}
function lines(svgId,lgId,series,colors){
 const s=$(svgId);$(lgId).innerHTML=series.map((x,i)=>`<span><i style="background:${colors[i]}"></i>${esc(x[0])}</span>`).join('');
 const draw=()=>{const W=s.clientWidth,H=s.clientHeight;if(!W)return;const m={l:40,r:W<480?14:54,t:12,b:28},n=YRS.length;
  const X=i=>m.l+(W-m.l-m.r)*i/(n-1),Y=v=>m.t+(H-m.t-m.b)*(1-v/100);
  let g='';for(const v of [0,25,50,75,100])g+=`<line x1="${m.l}" x2="${W-m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--rule)"/><text x="${m.l-6}" y="${Y(v)+4}" text-anchor="end">${v}%</text>`;
  YRS.forEach((y,i)=>{if(W>=480||i%2===0)g+=`<text x="${X(i)}" y="${H-8}" text-anchor="middle">${y}</text>`});
  const ends=[];series.forEach((x,si)=>{let d='',pen=false;x[1].forEach((v,i)=>{if(v==null){pen=false;return}d+=(pen?'L':'M')+X(i)+','+Y(v);pen=true});
   g+=`<path d="${d}" fill="none" stroke="${colors[si]}" stroke-width="2.5" stroke-linejoin="round"/>`;
   g+=x[1].map((v,i)=>v==null?'':`<circle cx="${X(i)}" cy="${Y(v)}" r="4" fill="${colors[si]}" stroke="var(--card)" stroke-width="2"><title>${esc(x[0])} · ${YRS[i]}: ${v.toFixed(1)}%</title></circle>`).join('');
   const last=x[1].map((v,i)=>[v,i]).filter(q=>q[0]!=null).pop();if(last)ends.push([Y(last[0]),X(last[1]),Math.round(last[0]),colors[si]])});
  if(W>=480){ends.sort((a,b)=>a[0]-b[0]);for(let i=1;i<ends.length;i++)if(ends[i][0]-ends[i-1][0]<15)ends[i][0]=ends[i-1][0]+15;for(const e of ends)g+=`<text x="${e[1]+8}" y="${e[0]+4}" style="fill:${e[3]};font-weight:600">${e[2]}%</text>`}
  s.innerHTML=g};
 if(!s._ro){s._ro=new ResizeObserver(()=>s._draw&&s._draw());s._ro.observe(s)}s._draw=draw;draw();
}
const C3=['var(--c1)','var(--c2)','var(--c3)'];
function update(){
 const I=idx(),n=I.length,p=I.map(i=>R.p[i]),rev=p.reduce((a,b)=>a+b,0);
 const fk=[[fmt(n),'autos'],[Math.round(n/N*100)+'%','del total'],[n?fmt(med(p)):'—','precio mediano'],[Math.round(rev/tot*100)+'%','de los ingresos'],[n?fmt(med(I.map(i=>R.k[i]))):'—','millas medianas']];
 $('fk').innerHTML=fk.map(k=>`<div class="kpi"><b>${esc(k[0])}</b><span>${esc(k[1])}</span></div>`).join('');
 const by=YRS.map(y=>I.filter(i=>R.y[i]===y));
 bars('cy',YRS.map((y,j)=>[String(y),med(by[j].map(i=>R.p[i])),`${y}: ${fmt(by[j].length)} autos, ${fmt(med(by[j].map(i=>R.k[i])))} millas medianas`]));
 const KB=[[-1,5e3,'Hasta 5 mil'],[5e3,1e4,'5–10 mil'],[1e4,2e4,'10–20 mil'],[2e4,4e4,'20–40 mil'],[4e4,6e4,'40–60 mil'],[6e4,1e5,'60–100 mil'],[1e5,1e12,'Más de 100 mil']];
 const kb=KB.map(b=>I.filter(i=>R.k[i]>b[0]&&R.k[i]<=b[1]));
 bars('ck',KB.map((b,j)=>[b[2],med(kb[j].map(i=>R.p[i])),`${fmt(kb[j].length)} autos`]));
 const k0=med(kb[0].map(i=>R.p[i])),k3=med(kb[3].map(i=>R.p[i]));
 $('nk').textContent=k0&&k3?`Entre menos de 5 mil y 20–40 mil millas el precio mediano cae ${Math.round((1-k3/k0)*100)}%.`:'Sin datos suficientes para este filtro.';
 const share=(arr,k)=>by.map(g=>{const v=g.filter(i=>arr[i]>=0);return v.length>=15?v.filter(i=>arr[i]===k).length/v.length*100:null});
 lines('sf','lgf',[0,1,2].map(k=>[FL[FUELS[k]],share(R.f,k)]),C3);
 lines('st','lgt',[0,1,2].map(k=>[TL[TRANS[k]],share(R.t,k)]),C3);
 const mm=new Map();for(const i of I){const a=mm.get(R.m[i])||[];a.push(R.p[i]);mm.set(R.m[i],a)}
 const top=[...mm].map(([m,a])=>[D.models[m],a.length,med(a),a.reduce((x,y)=>x+y,0)]).sort((a,b)=>b[3]-a[3]).slice(0,8);
 $('tm').tBodies[0].innerHTML=top.length?top.map(r=>`<tr><td>${esc(r[0])}</td><td class="n">${fmt(r[1])}</td><td class="n">${fmt(r[2])}</td><td class="n">${rev?(r[3]/rev*100).toFixed(1):'0'}%</td></tr>`).join(''):'<tr><td colspan="4">Sin autos para este filtro.</td></tr>';
 const sg=['sed','suv','prem'].map(k=>{let u=0,r=0;for(const i of I)if(mseg[R.m[i]]===k){u++;r+=R.p[i]}return[SL[k],n?u/n*100:0,rev?r/rev*100:0]});
 $('sg').innerHTML=sg.map(r=>`<div class="pair"><span class="lab">${r[0]}</span><div class="pb"><div class="b1" style="width:${r[1]}%"></div><span>${r[1].toFixed(1)}%</span></div><div class="pb"><div class="b2" style="width:${r[2]}%"></div><span>${r[2].toFixed(1)}%</span></div></div>`).join('');
}
$('fseg').addEventListener('click',e=>{const b=e.target.closest('[data-s]');if(!b)return;fs=b.dataset.s;for(const o of $('fseg').children)o.setAttribute('aria-pressed',o===b);update()});
$('ffuel').addEventListener('change',e=>{ff=e.target.value;update()});
$('ftr').addEventListener('change',e=>{ft=e.target.value;update()});
$('tfu').innerHTML=FUELS.slice(0,3).map((f,i)=>`<option value="${i}">${FL[f]}</option>`).join('');
$('ttr').innerHTML=TRANS.map((t,i)=>`<option value="${i}">${TL[t]}</option>`).join('');
function yrs(){const m=+$('tmod').value,r=D.yr[m],cur=+$('tyr').value||r[1]-1;let o='';for(let y=r[1];y>=Math.max(r[0],r[1]-15);y--)o+=`<option value="${y}"${y===Math.min(Math.max(cur,r[0]),r[1])?' selected':''}>${y}</option>`;$('tyr').innerHTML=o}
const est=(m,y,k,f,t)=>Math.exp(Cf.c+Cf.model[m]+Cf.fuel[f]+Cf.tr[t]+Cf.age*(SY-y)+Cf.mil*k/1e4+Cf.eng*D.eng[m]);
function tas(){const m=+$('tmod').value,y=+$('tyr').value,k=Math.max(0,+$('tkm').value||0),an=Math.max(0,+$('tan').value||0),f=+$('tfu').value,t=+$('ttr').value;
 const a=est(m,y,k,f,t),b=a*Math.exp(Cf.age+Cf.mil*an/1e4),e=Math.exp(Cf.sd);
 $('v25').textContent=fmt(a);$('r25').textContent=`rango ${fmt(a/e)} – ${fmt(a*e)}`;
 $('v26').textContent=fmt(b);$('d26').textContent=`−${fmt(a-b)} (−${((1-b/a)*100).toFixed(1)}%)`}
function initTas(){
 const order=D.models.map((m,i)=>[m,i,R.m.filter(x=>x===i).length]).sort((a,b)=>b[2]-a[2]);
 $('tmod').innerHTML=order.map(o=>`<option value="${o[1]}">${esc(o[0])}</option>`).join('');
 const pref=D.models.indexOf('3 Series');$('tmod').value=String(pref>=0?pref:order[0][1]);$('tyr').innerHTML='';yrs();$('tfu').value='0';$('ttr').value='0';
 $('ntas').textContent=`Modelo estadístico sobre ${fmt(Cf.n)} ventas de autos de ${Cf.y0} en adelante (explica el ${Math.round(Cf.r2*100)}% de las diferencias de precio). Rango: ±1 desviación del error.`;
 $('iv').value=Math.round(tot/N/100)*100;tas();
}
$('tmod').addEventListener('change',()=>{yrs();tas()});
for(const id of ['tyr','tfu','ttr'])$(id).addEventListener('change',tas);
for(const id of ['tkm','tan'])$(id).addEventListener('input',tas);
function inv(){const u=Math.max(0,+$('iu').value||0),v=Math.max(0,+$('iv').value||0),m=+$('im').value,base=u*v;
 const loss=mm=>base*(1-Math.exp(Cf.age*mm/12));
 $('imv').textContent=m;$('il').textContent=fmt(loss(m));$('ip').textContent=`${(loss(m)/Math.max(base,1)*100).toFixed(1)}% del valor del stock`;$('i1').textContent=fmt(loss(1));
 $('ninv').textContent=`Solo considera la pérdida por antigüedad (${p1(1-Math.exp(Cf.age))}% al año). El uso adicional y el costo financiero la aumentan.`}
for(const id of ['iu','iv','im'])$(id).addEventListener('input',inv);
function renderMeth(){
 const low=(()=>{const y=YRS[YRS.length-2],k=R.k.filter((_,i)=>R.y[i]===y);return[y,med(k)]})();
 $('meth').innerHTML=[`${fmt(N)} ventas válidas${D.dup?`; se quitaron ${fmt(D.dup)} filas duplicadas`:''}${D.bad?`; se descartaron ${fmt(D.bad)} filas sin modelo, año o precio válidos`:''}.`,
  `El modelo de precio es una regresión del logaritmo del precio sobre modelo, combustible, transmisión, antigüedad, millas y cilindrada (autos de ${Cf.y0} en adelante). Explica el ${Math.round(Cf.r2*100)}% de la variación de precios.`,
  `Antigüedad: −${p1(1-Math.exp(Cf.age))}% por año. Kilometraje: −${p1(1-Math.exp(Cf.mil))}% por cada 10,000 millas.${Cf.hybOk?` Híbrido: ${p1(Math.exp(Cf.fuel[2])-1)}%`:''}${Cf.manualOk?`; manual: ${p1(Math.exp(Cf.tr[2])-1)}% frente a autos equivalentes.`:'.'}`,
  'Las ventas históricas no tienen fecha exacta (solo año de venta), por lo que no se mide estacionalidad; las tendencias se infieren del año de fabricación.',
  `Los autos de ${low[0]} tienen una mediana de ~${fmt(low[1])} millas: conviene validar que el kilometraje sea coherente con su antigüedad.`,
  'Los montos están en libras esterlinas (GBP).'].map(x=>`<li>${esc(x)}</li>`).join('');
}
const NK=s=>String(s==null?'':s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9]/g,'');
const CC={model:['model','modelo'],year:['year','ano','anio','anofabricacion','yearmodel'],price:['price','precio','valor','precioventa','monto'],trans:['transmission','transmision','caja','tipocaja'],km:['mileage','millas','kilometraje','km','kms','millaje'],fuel:['fueltype','fuel','combustible','tipocombustible'],eng:['enginesize','engine','motor','cilindrada']};
function fuelIdx(v){const s=NK(v);if(/diesel/.test(s))return 0;if(/petrol|gasol|nafta/.test(s))return 1;if(/hybrid|hibrid/.test(s))return 2;if(/electr/.test(s))return 3;return 4}
function trIdx(v){const s=NK(v);if(/semi|secuen|dct|tiptronic/.test(s))return 0;if(/manual|mecan|standard/.test(s))return 2;if(/auto/.test(s))return 1;return -1}
const num=v=>{if(typeof v==='number')return v;let s=String(v||'').replace(/[^\d,.\-]/g,'');if(s.includes(',')&&s.includes('.'))s=s.lastIndexOf(',')>s.lastIndexOf('.')?s.replace(/\./g,'').replace(',','.'):s.replace(/,/g,'');else if(/,\d{1,2}$/.test(s))s=s.replace(',','.');else s=s.replace(/,/g,'');return parseFloat(s)};
function fromTable(table,src,minRows=50){
 const hi=table.findIndex(r=>r.filter(c=>String(c).trim()!=='').length>=3);if(hi<0)throw new Error('El archivo está vacío o no tiene encabezados.');
 const h=table[hi].map(NK),C={};for(const k in CC){C[k]=-1;for(const c of CC[k]){const i=h.indexOf(c);if(i>=0){C[k]=i;break}}}
 const miss=['model','year','price'].filter(k=>C[k]<0);if(miss.length)throw new Error('Faltan columnas: '+miss.map(k=>({model:'modelo',year:'año',price:'precio'})[k]).join(', ')+'.');
 const seen=new Set(),models=[],mi=new Map(),rows={m:[],y:[],p:[],t:[],k:[],f:[],e:[]};let dup=0,bad=0;
 for(const r of table.slice(hi+1)){if(!r.some(c=>String(c).trim()!==''))continue;
  const key=r.map(c=>String(c).trim()).join('|');if(seen.has(key)){dup++;continue}seen.add(key);
  const m=String(r[C.model]).trim(),y=Math.round(num(r[C.year])),p=num(r[C.price]);
  if(!m||!(y>1950&&y<2101)||!(p>0)){bad++;continue}
  if(!mi.has(m)){mi.set(m,models.length);models.push(m)}
  rows.m.push(mi.get(m));rows.y.push(y);rows.p.push(p);rows.t.push(C.trans>=0?trIdx(r[C.trans]):-1);
  const k=C.km>=0?num(r[C.km]):0;rows.k.push(isFinite(k)?k:0);rows.f.push(C.fuel>=0?fuelIdx(r[C.fuel]):-1);const e=C.eng>=0?num(r[C.eng]):0;rows.e.push(isFinite(e)?e:0)}
 if(rows.p.length<minRows)throw new Error(`Solo encontré ${rows.p.length} ventas válidas; se necesitan al menos ${minRows}.`);
 return{src,dup,bad,models,rows};
}
window.Dash={
  setData,parseDelim,fromTable,med,fmt,esc,FUELS,TRANS,FL,TL,
  est:(m,y,k,f,t)=>est(m,y,k,f,t),
  get D(){return D},get Cf(){return Cf},get N(){return N},get SY(){return SY}
};
})();
