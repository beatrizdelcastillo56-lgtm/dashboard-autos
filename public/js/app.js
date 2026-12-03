/* App: acceso, roles, carga desde Supabase y gestión de datos (agregar, modificar, eliminar) */
(function(){
'use strict';
const C=window.APP_CONFIG;
const sb=window.supabase.createClient(C.SUPABASE_URL,C.SUPABASE_KEY);
const $=id=>document.getElementById(id);
const E=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const F=n=>n==null||n===''||!isFinite(+n)?'—':Number(n).toLocaleString('en-US',{maximumFractionDigits:2});
const fdt=x=>x?new Date(x).toLocaleString('es-PE',{dateStyle:'short',timeStyle:'short'}):'—';
const RANK={lector:1,editor:2,admin:3};
const ROLES={admin:'Administrador',editor:'Editor',lector:'Lector'};
const S={perfil:null,cat:{},anio:null,tab:'ventas',rows:[],act:{},ventas:{q:'',pag:0,anio:'',del:false},hist:{tabla:'',accion:''}};
const can=r=>!!S.perfil&&RANK[S.perfil.rol]>=RANK[r];
const act=a=>(a||[]).filter(x=>!x.eliminado_en);
const nameOf=(arr,id,k='nombre')=>((arr||[]).find(x=>x.id===id)||{})[k]??'';
const val=(f,n)=>{const el=f.elements[n];return el&&el.value!=null?String(el.value).trim():''};
const debounce=(fn,ms)=>{let t;return(...a)=>{clearTimeout(t);t=setTimeout(()=>fn(...a),ms)}};
const PG=25,YMAX=()=>new Date().getFullYear()+1,HOY=()=>{const d=new Date();d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,10)};

async function q(p){const {data,error}=await p;if(error)throw error;return data}
function show(v){for(const id of ['vLogin','vPend','vRecov','vLoad','vApp'])$(id).hidden=id!==v}
function toast(t,err){const el=$('toast');el.textContent=t;el.className='toast'+(err?' err':'');el.hidden=false;clearTimeout(toast._t);toast._t=setTimeout(()=>el.hidden=true,err?8000:3500)}
function errMsg(e){
 const m=(e&&(e.message||e.error_description))||String(e),c=e&&e.code;
 if(c==='23505')return 'Ya existe un registro con ese valor (VIN, placa, nombre o ID fiscal repetido).';
 if(c==='23503')return 'El registro está relacionado con otros datos y no se puede guardar así.';
 if(c==='23514')return 'Un valor está fuera del rango permitido.';
 if(c==='22P02'||c==='22007'||c==='22008')return 'Hay un valor con formato inválido.';
 if(c==='42501'||/row-level security|permission denied/i.test(m))return 'No tiene permiso para esta acción.';
 if(/Invalid login credentials/i.test(m))return 'Correo o contraseña incorrectos.';
 if(/Email not confirmed/i.test(m))return 'Debe confirmar su correo antes de ingresar (revise su bandeja de entrada).';
 if(/rate limit|too many/i.test(m))return 'Demasiados intentos. Espere unos minutos e inténtelo de nuevo.';
 if(/Failed to fetch|NetworkError|Load failed/i.test(m))return 'No hay conexión con la base de datos. Revise su internet.';
 if(/JWT expired|session/i.test(m)&&/expired|missing/i.test(m))return 'Su sesión expiró. Vuelva a ingresar.';
 return m;
}

/* ---------------- Acceso ---------------- */
let mode='in',recovering=false,started=false;
function lmsg(t,k){$('lMsg').textContent=t;$('lMsg').className='amsg'+(k?' '+k:'')}
function setMode(m){
 mode=m;$('lNomW').hidden=m!=='up';$('lPassW').hidden=m==='forgot';$('lForgot').hidden=m!=='in';
 $('lBtn').textContent={in:'Ingresar',up:'Crear cuenta',forgot:'Enviar enlace'}[m];
 $('lMode').textContent=m==='in'?'Crear una cuenta':'Ya tengo cuenta';
 $('lPass').autocomplete=m==='up'?'new-password':'current-password';
 $('lSub').textContent={in:'Inicie sesión para ver y gestionar las ventas.',up:'Cree su cuenta. Un administrador deberá activarla y asignarle un rol.',forgot:'Le enviaremos un enlace para crear una nueva contraseña.'}[m];
 lmsg('');
}
$('lMode').onclick=()=>setMode(mode==='in'?'up':'in');
$('lForgot').onclick=()=>setMode('forgot');
$('fLogin').onsubmit=async e=>{
 e.preventDefault();
 const email=$('lEmail').value.trim().toLowerCase(),pass=$('lPass').value;
 if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))return lmsg('Ingrese un correo válido.','err');
 if(mode!=='forgot'&&pass.length<8)return lmsg('La contraseña debe tener al menos 8 caracteres.','err');
 $('lBtn').disabled=true;lmsg('Procesando…');
 const back=location.origin+location.pathname;
 try{
  if(mode==='in'){await q(sb.auth.signInWithPassword({email,password:pass}));lmsg('')}
  else if(mode==='up'){
   const d=await q(sb.auth.signUp({email,password:pass,options:{data:{nombre:$('lNom').value.trim()},emailRedirectTo:back}}));
   if(!d.session){setMode('in');lmsg('Cuenta creada. Revise su correo y confirme la cuenta; luego un administrador debe activarla.','ok')}
  }else{
   await q(sb.auth.resetPasswordForEmail(email,{redirectTo:back}));
   setMode('in');lmsg('Si el correo está registrado, recibirá un enlace para cambiar la contraseña.','ok');
  }
 }catch(err){lmsg(errMsg(err),'err')}
 finally{$('lBtn').disabled=false}
};
$('fRecov').onsubmit=async e=>{
 e.preventDefault();const a=$('rPass').value,b=$('rPass2').value,m=$('rMsg');
 const bad=t=>{m.textContent=t;m.className='amsg err'};
 if(a.length<8)return bad('La contraseña debe tener al menos 8 caracteres.');
 if(a!==b)return bad('Las contraseñas no coinciden.');
 try{await q(sb.auth.updateUser({password:a}));recovering=false;history.replaceState(null,'',location.pathname);toast('Contraseña actualizada.');start()}
 catch(err){bad(errMsg(err))}
};
const salir=async()=>{try{await sb.auth.signOut()}catch{}started=false;S.perfil=null;setMode('in');show('vLogin')};
$('btnOut').onclick=salir;$('pOut').onclick=salir;$('pRe').onclick=()=>{started=false;start()};

sb.auth.onAuthStateChange((ev)=>{
 if(ev==='PASSWORD_RECOVERY'){recovering=true;show('vRecov');return}
 if(ev==='SIGNED_OUT'){started=false;S.perfil=null;if(!recovering){setMode('in');show('vLogin')}return}
 if(ev==='SIGNED_IN'&&!recovering&&!started)setTimeout(start,0);
});

async function start(){
 if(recovering)return;
 const {data:{session}}=await sb.auth.getSession();
 if(!session){show('vLogin');return}
 if(started)return;started=true;
 show('vLoad');$('ldMsg').textContent='Cargando su perfil…';
 try{
  const p=await q(sb.from('perfiles').select('*').eq('id',session.user.id).maybeSingle());
  if(!p||!p.activo){started=false;$('pEmail').textContent=session.user.email;show('vPend');return}
  S.perfil=p;
  $('uEmail').textContent=p.nombre||p.email;$('uRol').textContent=ROLES[p.rol];
  for(const el of document.querySelectorAll('[data-min]'))el.hidden=!can(el.dataset.min);
  $('ldMsg').textContent='Cargando catálogos y ventas…';
  await loadCat();
  await loadAnios(true);
  show('vApp');
  await loadDash();
  renderTabs();
 }catch(err){started=false;show('vLogin');lmsg(errMsg(err),'err')}
}

/* ---------------- Datos ---------------- */
async function loadCat(){
 const [mod,mar,seg,com,tra,suc,pro,mon]=await Promise.all([
  q(sb.from('modelos').select('*').order('nombre')),
  q(sb.from('marcas').select('*').order('nombre')),
  q(sb.from('segmentos').select('*').order('id')),
  q(sb.from('combustibles').select('*').order('orden')),
  q(sb.from('transmisiones').select('*').order('orden')),
  q(sb.from('sucursales').select('*').order('nombre')),
  q(sb.from('proveedores').select('*').order('nombre')),
  q(sb.from('monedas').select('*').order('codigo'))]);
 S.cat={mod,mar,seg,com,tra,suc,pro,mon};
}
async function loadAnios(pick){
 const rows=await q(sb.rpc('anios_venta')),sel=$('sy'),y=new Date().getFullYear();
 if(!rows.length){sel.innerHTML=`<option value="${y}">${y} (sin ventas)</option>`;S.anio=y;return}
 sel.innerHTML=rows.map(r=>`<option value="${r.anio}">${r.anio} (${F(r.ventas)} ventas)</option>`).join('');
 if(pick||!rows.some(r=>r.anio===S.anio)){const big=rows.find(r=>r.ventas>=C.MIN_VENTAS_ANALISIS);S.anio=(big||rows[0]).anio}
 sel.value=String(S.anio);
}
$('sy').onchange=()=>{S.anio=+$('sy').value;loadDash()};

async function loadDash(){
 $('msg').textContent='Actualizando datos…';$('msg').className='msg';
 try{
  const d=await q(sb.rpc('datos_dashboard',{p_anio:S.anio}));
  d.rows.p=d.rows.p.map(Number);d.rows.e=d.rows.e.map(Number);d.rows.k=d.rows.k.map(Number);
  d.src=`base de datos Supabase, consultada el ${fdt(new Date())}`;
  const n=d.rows.p.length;
  if(n<C.MIN_VENTAS_ANALISIS){
   $('ana').hidden=true;$('nodata').hidden=false;
   $('h1').textContent=`Ventas ${S.anio}`;$('kpis').innerHTML='';
   $('src').textContent=`${F(n)} ventas registradas en ${S.anio}. Montos en libras esterlinas (GBP).`;
   $('nodataTxt').innerHTML=`<h2>Pocas ventas en ${E(S.anio)} para el análisis</h2><p class="lead">Hay ${F(n)} venta(s) en ${E(S.anio)}. Las predicciones, el tasador y los gráficos necesitan al menos ${C.MIN_VENTAS_ANALISIS}. Elija otro año en “Año de las ventas” o registre más ventas abajo.</p>`;
  }else{
   $('ana').hidden=false;$('nodata').hidden=true;
   Dash.setData(d);
   await stockToSim();
  }
  $('msg').textContent='';
 }catch(err){$('msg').textContent='No se pudieron cargar los datos: '+errMsg(err);$('msg').className='msg err'}
}
async function stockToSim(){
 try{
  const {data,count,error}=await sb.from('v_stock').select('costo',{count:'exact'}).limit(1000);
  if(error||!count)return;
  $('iu').value=count;
  const c=(data||[]).map(r=>+r.costo).filter(x=>x>0);
  if(c.length)$('iv').value=Math.max(1000,Math.round(c.reduce((a,b)=>a+b,0)/c.length/100)*100);
  $('iu').dispatchEvent(new Event('input'));
 }catch{}
}
const refresh=debounce(async()=>{try{await loadAnios(false);await loadDash()}catch(err){toast(errMsg(err),true)}},300);

/* ---------------- Utilidades de interfaz ---------------- */
const B=(a,label,cls='sec',dis)=>`<button type="button" class="btn sm ${cls}" data-a="${a}"${dis?' disabled':''}>${E(label)}</button>`;
function grid(cols,rows,acts){
 if(!rows.length)return '<p class="note">Sin registros para mostrar.</p>';
 return `<div class="scroll"><table class="grid"><thead><tr>${cols.map(c=>`<th class="${c[2]||''}">${E(c[0])}</th>`).join('')}${acts?'<th class="n">Acciones</th>':''}</tr></thead><tbody>${
  rows.map((r,i)=>`<tr data-i="${i}" class="${r.eliminado_en?'del':''}">${cols.map(c=>`<td class="${c[2]||''}">${c[1](r)}</td>`).join('')}${acts?`<td><div class="acts">${acts(r)}</div></td>`:''}</tr>`).join('')}</tbody></table></div>`;
}
const opt=(arr,sel,lab='nombre',empty)=>(empty!=null?`<option value="">${E(empty)}</option>`:'')+(arr||[]).map(x=>{const v=x.id??x.codigo;return `<option value="${E(v)}"${String(v)===String(sel??'')?' selected':''}>${E(typeof lab==='function'?lab(x):x[lab])}</option>`}).join('');
const fld=(label,html,req,full)=>`<label class="f${full?' full':''}"><span class="${req?'req':''}">${E(label)}</span>${html}</label>`;
const badge=(t,k)=>`<span class="badge${k?' '+k:''}">${E(t)}</span>`;

function openDlg(title,inner,onSave,saveLabel='Guardar',danger){
 const d=$('dlg'),f=$('dForm');
 f.innerHTML=`<h3>${E(title)}</h3>${inner}<div class="ferr" id="dErr" role="alert" hidden></div><div class="dact"><button type="button" class="btn sec" id="dCancel">Cancelar</button>${onSave?`<button type="submit" class="btn${danger?' dan':''}" id="dOk">${E(saveLabel)}</button>`:''}</div>`;
 $('dCancel').onclick=()=>d.close();
 f.onsubmit=async e=>{
  e.preventDefault();if(!onSave)return;
  $('dErr').hidden=true;$('dOk').disabled=true;
  try{const r=await onSave(f);if(r!==false)d.close()}
  catch(err){$('dErr').textContent=errMsg(err);$('dErr').hidden=false;$('dErr').scrollIntoView({block:'nearest'})}
  finally{if($('dOk'))$('dOk').disabled=false}
 };
 if(!d.open)d.showModal();
 return f;
}
function confirmar(title,html,label='Confirmar',danger=true,typed){
 return new Promise(res=>{
  let done=false;
  openDlg(title,`<p>${html}</p>${typed?fld(`Escriba ${typed} para confirmar`,'<input id="cTyped" autocomplete="off">',1):''}`,async()=>{
   if(typed&&$('cTyped').value.trim()!==typed)throw new Error(`Debe escribir ${typed} exactamente.`);
   done=true;res(true);
  },label,danger);
  $('dlg').addEventListener('close',()=>{if(!done)res(false)},{once:true});
 });
}
async function ejecutar(fn,okMsg){try{await fn();if(okMsg)toast(okMsg);return true}catch(err){toast(errMsg(err),true);return false}}
$('tabBody').addEventListener('click',e=>{
 const b=e.target.closest('[data-a]');if(!b||b.disabled)return;
 const tr=b.closest('tr[data-i]'),r=tr?S.rows[+tr.dataset.i]:null,fn=S.act[b.dataset.a];
 if(fn)fn(r,b);
});

/* ---------------- Pestañas ---------------- */
const TABS=[['ventas','Ventas','lector'],['stock','Stock y compras','lector'],['prov','Proveedores','lector'],['cat','Catálogos','admin'],['users','Usuarios','admin'],['hist','Historial','admin']];
function renderTabs(){
 $('gLead').textContent={
  admin:'Como administrador puede agregar, modificar, eliminar y restaurar registros, gestionar catálogos y usuarios, y revisar el historial de cambios.',
  editor:'Como editor puede agregar y modificar ventas, compras y proveedores, e importar archivos. Eliminar requiere un administrador.',
  lector:'Como lector puede consultar los datos. Para modificarlos, pida a un administrador que cambie su rol.'}[S.perfil.rol];
 $('tabs').innerHTML=TABS.filter(t=>can(t[2])).map(t=>`<button type="button" role="tab" data-t="${t[0]}" aria-selected="${t[0]===S.tab}">${t[1]}</button>`).join('');
 openTab(S.tab);
}
$('tabs').onclick=e=>{const b=e.target.closest('[data-t]');if(b)openTab(b.dataset.t)};
function openTab(t){
 S.tab=t;S.rows=[];S.act={};
 for(const b of $('tabs').children)b.setAttribute('aria-selected',b.dataset.t===t);
 ({ventas:tabVentas,stock:tabStock,prov:tabProv,cat:tabCat,users:tabUsers,hist:tabHist})[t]();
}

/* ---------------- Vehículo (campos comunes) ---------------- */
function vehFields(v={}){
 const mods=act(S.cat.mod).slice().sort((a,b)=>a.nombre.localeCompare(b.nombre,'es',{numeric:true}));
 return `<fieldset><legend>Vehículo</legend><div class="dgrid">
 ${fld('Modelo',`<select name="modelo_id" required>${opt(mods,v.modelo_id,m=>m.nombre+' · '+nameOf(S.cat.mar,m.marca_id),'Elija…')}</select>`,1)}
 ${fld('Año de fabricación',`<input name="anio_fabricacion" type="number" min="1990" max="${YMAX()}" step="1" required inputmode="numeric" value="${E(v.anio_fabricacion??'')}">`,1)}
 ${fld('Combustible',`<select name="combustible_id">${opt(act(S.cat.com),v.combustible_id,'nombre','—')}</select>`)}
 ${fld('Transmisión',`<select name="transmision_id">${opt(act(S.cat.tra),v.transmision_id,'nombre','—')}</select>`)}
 ${fld('Cilindrada (litros)',`<input name="cilindrada" type="number" min="0" max="8" step="0.1" inputmode="decimal" value="${E(v.cilindrada??'')}">`)}
 ${fld('Millas',`<input name="millas" type="number" min="0" max="1000000" step="1" required inputmode="numeric" value="${E(v.millas??'')}">`,1)}
 ${fld('VIN (17 caracteres)',`<input name="vin" maxlength="17" autocomplete="off" value="${E(v.vin??'')}">`)}
 ${fld('Placa',`<input name="placa" maxlength="12" autocomplete="off" value="${E(v.placa??'')}">`)}
 </div></fieldset>`;
}
function vehData(f){
 const v={};for(const k of ['modelo_id','anio_fabricacion','combustible_id','transmision_id','cilindrada','millas','vin','placa'])v[k]=val(f,k);
 if(!v.modelo_id)throw new Error('Elija el modelo del vehículo.');
 if(!(Number.isInteger(+v.anio_fabricacion)&&+v.anio_fabricacion>=1990&&+v.anio_fabricacion<=YMAX()))throw new Error(`El año de fabricación debe estar entre 1990 y ${YMAX()}.`);
 if(v.millas===''||!Number.isInteger(+v.millas)||+v.millas<0||+v.millas>1e6)throw new Error('Las millas deben ser un número entero entre 0 y 1,000,000.');
 if(v.cilindrada!==''&&!(+v.cilindrada>=0&&+v.cilindrada<=8))throw new Error('La cilindrada debe estar entre 0 y 8.0 litros.');
 v.vin=v.vin.toUpperCase();
 if(v.vin&&!/^[A-HJ-NPR-Z0-9]{17}$/.test(v.vin))throw new Error('El VIN debe tener 17 letras o números (sin I, O ni Q).');
 v.placa=v.placa.toUpperCase();
 if(v.placa&&(v.placa.length<3||v.placa.length>12))throw new Error('La placa debe tener entre 3 y 12 caracteres.');
 v.vin=v.vin||null;v.placa=v.placa||null;
 return v;
}
const monedaSel=sel=>`<select name="moneda">${opt((S.cat.mon||[]).filter(m=>m.activo||m.codigo===sel),sel||C.MONEDA,m=>m.codigo+' · '+m.nombre)}</select>`;
const sucSel=sel=>`<select name="sucursal_id">${opt(act(S.cat.suc).filter(s=>s.activo||s.id===sel),sel,'nombre','—')}</select>`;

/* ---------------- Ventas ---------------- */
async function tabVentas(){
 const V=S.ventas;if(V.anio==='')V.anio=String(S.anio);
 const years=[...$('sy').options].map(o=>o.value);
 $('tabBody').innerHTML=`<div class="tool">
  <label class="f grow">Buscar modelo<input id="vq" type="search" value="${E(V.q)}" placeholder="Ej.: X3, 3 Series"></label>
  <label class="f">Año de venta<select id="va"><option value="">Todos</option>${years.map(y=>`<option${y===V.anio?' selected':''}>${E(y)}</option>`).join('')}</select></label>
  ${can('admin')?`<label class="chk"><input type="checkbox" id="vdel"${V.del?' checked':''}>Ver eliminadas</label>`:''}
  ${can('editor')?B('nueva','Nueva venta',''):''}
 </div><div id="vlist"><p class="note">Cargando…</p></div>`;
 $('vq').oninput=debounce(()=>{V.q=$('vq').value.trim();V.pag=0;listVentas()},350);
 $('va').onchange=()=>{V.anio=$('va').value;V.pag=0;listVentas()};
 if($('vdel'))$('vdel').onchange=()=>{V.del=$('vdel').checked;V.pag=0;listVentas()};
 S.act={
  nueva:()=>formVenta(null),
  editar:r=>formVenta(r),
  eliminar:async r=>{
   if(!await confirmar('Eliminar venta',`¿Eliminar la venta #${r.venta_id}: ${E(r.modelo)} ${r.anio_fabricacion}, ${F(r.precio)} ${E(r.moneda)}? Quedará marcada como eliminada y podrá restaurarse.`,'Eliminar'))return;
   if(await ejecutar(()=>q(sb.rpc('eliminar_registro',{p_tabla:'ventas',p_id:r.venta_id})),'Venta eliminada.')){listVentas();refresh()}
  },
  restaurar:async r=>{if(await ejecutar(()=>q(sb.rpc('eliminar_registro',{p_tabla:'ventas',p_id:r.venta_id,p_restaurar:true})),'Venta restaurada.')){listVentas();refresh()}},
  prev:()=>{if(V.pag>0){V.pag--;listVentas()}},
  next:()=>{V.pag++;listVentas()}
 };
 await listVentas();
}
async function listVentas(){
 const V=S.ventas,el=$('vlist');if(!el)return;
 try{
  let qq=sb.from(V.del?'v_ventas_eliminadas':'v_ventas').select('*',{count:'exact'});
  if(V.anio)qq=qq.eq('anio_venta',+V.anio);
  if(V.q)qq=qq.ilike('modelo',`%${V.q.replace(/[%_,()*\\]/g,'')}%`);
  qq=qq.order(V.del?'eliminado_en':'venta_id',{ascending:false}).range(V.pag*PG,V.pag*PG+PG-1);
  const {data,count,error}=await qq;if(error)throw error;
  const pages=Math.max(1,Math.ceil((count||0)/PG));
  if(V.pag>=pages&&V.pag>0){V.pag=pages-1;return listVentas()}
  S.rows=data;
  const cols=V.del
   ?[['ID',r=>r.venta_id,'n'],['Modelo',r=>E(r.modelo)],['Año fab.',r=>r.anio_fabricacion,'n'],['Venta',r=>E(r.fecha_venta||r.anio_venta)],['Precio',r=>F(r.precio),'n'],['Eliminada',r=>E(fdt(r.eliminado_en))],['Por',r=>E(r.eliminado_por||'—')]]
   :[['ID',r=>r.venta_id,'n'],['Venta',r=>E(r.fecha_venta||r.anio_venta)],['Modelo',r=>E(r.modelo)],['Año fab.',r=>r.anio_fabricacion,'n'],['Combustible',r=>E(Dash.FL[r.combustible]||'—')],['Transmisión',r=>E(Dash.TL[r.transmision]||'—')],['Millas',r=>F(r.millas),'n'],['Precio',r=>F(r.precio)+' '+E(r.moneda),'n'],['Sucursal',r=>E(r.sucursal||'—')],['Origen',r=>badge(r.origen)]];
  const acts=V.del?(can('admin')?()=>B('restaurar','Restaurar'):null):(can('editor')?()=>B('editar','Editar')+(can('admin')?B('eliminar','Eliminar','dan'):''):null);
  el.innerHTML=grid(cols,data,acts)+`<div class="pager"><span>${F(count||0)} ventas · página ${V.pag+1} de ${pages}</span>${B('prev','Anterior','sec',V.pag===0)}${B('next','Siguiente','sec',V.pag+1>=pages)}</div>`;
 }catch(err){el.innerHTML=`<p class="ferr">${E(errMsg(err))}</p>`}
}

async function formVenta(r,pre={}){
 const nuevo=!r;let stock=[];
 if(nuevo){try{stock=await q(sb.from('v_stock').select('vehiculo_id,modelo,modelo_id,anio_fabricacion,millas,placa,costo,combustible_id,transmision_id,fecha_compra').order('vehiculo_id',{ascending:false}).limit(1000))}catch{}}
 const fromStock=!!pre.vehiculo_id;
 const inner=`${nuevo?`<div class="sub" role="radiogroup" aria-label="Origen del vehículo">
   <label class="chk"><input type="radio" name="orig" value="nuevo"${fromStock?'':' checked'}>Vehículo nuevo en el sistema</label>
   <label class="chk"><input type="radio" name="orig" value="stock"${fromStock?' checked':''}${stock.length?'':' disabled'}>Vehículo del stock (${stock.length})</label></div>
   <div id="pStock"${fromStock?'':' hidden'}>${fld('Vehículo en stock',`<select name="stock_id">${opt(stock.map(s=>({id:s.vehiculo_id,nombre:`#${s.vehiculo_id} · ${s.modelo} ${s.anio_fabricacion} · ${F(s.millas)} millas${s.placa?' · '+s.placa:''}${s.costo?' · costo '+F(s.costo):''}`})),pre.vehiculo_id,'nombre','Elija…')}</select>`,1,1)}</div>`:''}
  <div id="pVeh"${fromStock?' hidden':''}>${vehFields(r||{})}</div>
  <fieldset><legend>Venta</legend><div class="dgrid">
  ${fld('Fecha de venta',`<input name="fecha_venta" type="date" min="1990-01-01" max="${HOY()}" value="${E(r?(r.fecha_venta??''):HOY())}">`)}
  ${fld('Año de venta (si no hay fecha)',`<input name="anio_venta" type="number" min="1990" max="${YMAX()}" step="1" inputmode="numeric" value="${E(r?.anio_venta??new Date().getFullYear())}">`)}
  ${fld('Precio de venta',`<input name="precio" type="number" min="0.01" step="0.01" required inputmode="decimal" value="${E(r?.precio??'')}">`,1)}
  ${fld('Moneda',monedaSel(r?.moneda))}
  ${fld('Sucursal',sucSel(r?.sucursal_id))}
  ${fld('Notas',`<textarea name="notas" maxlength="500">${E(r?.notas??'')}</textarea>`,0,1)}
  </div>
  <p class="note" id="wNote"></p>
  <div class="warn" id="wBox" hidden><span id="wTxt"></span><label class="chk"><input type="checkbox" id="wOk">Confirmo que el precio es correcto</label></div>
  </fieldset>`;
 const f=openDlg(r?`Editar venta #${r.venta_id}`:'Nueva venta',inner,async f=>{
  const orig=nuevo?(f.querySelector('input[name=orig]:checked')||{}).value:'nuevo';
  let vehId=null,veh=null,yfab;
  if(orig==='stock'){vehId=+val(f,'stock_id');if(!vehId)throw new Error('Elija el vehículo del stock.');yfab=(stock.find(s=>s.vehiculo_id===vehId)||{}).anio_fabricacion}
  else{veh=vehData(f);yfab=+veh.anio_fabricacion}
  const v={fecha_venta:val(f,'fecha_venta')||null,anio_venta:val(f,'anio_venta'),precio:val(f,'precio'),moneda:val(f,'moneda')||C.MONEDA,sucursal_id:val(f,'sucursal_id')||null,notas:val(f,'notas')};
  if(!(+v.precio>0))throw new Error('Ingrese un precio de venta mayor a 0.');
  if(+v.precio>10000000)throw new Error('El precio parece demasiado alto. Revise el monto.');
  if(v.fecha_venta){if(v.fecha_venta>HOY())throw new Error('La fecha de venta no puede ser futura.');v.anio_venta=+v.fecha_venta.slice(0,4)}
  else if(!(Number.isInteger(+v.anio_venta)&&+v.anio_venta>=1990&&+v.anio_venta<=YMAX()))throw new Error('Indique la fecha de venta o un año de venta válido.');
  if(yfab&&+v.anio_venta<yfab-1)throw new Error(`El año de venta (${v.anio_venta}) no puede ser anterior al de fabricación (${yfab}).`);
  if(orig==='stock'){const s=stock.find(x=>x.vehiculo_id===vehId);if(s&&s.fecha_compra&&v.fecha_venta&&v.fecha_venta<s.fecha_compra)throw new Error(`La fecha de venta es anterior a la compra (${s.fecha_compra}).`)}
  if(!$('wBox').hidden&&!$('wOk').checked)throw new Error('El precio se aleja mucho del valor estimado: revíselo o marque “Confirmo que el precio es correcto”.');
  if(veh)v.millas_al_vender=veh.millas;
  await q(sb.rpc('guardar_venta',{p_venta_id:r?r.venta_id:null,p_vehiculo_id:vehId,p_vehiculo:veh,p_venta:v}));
  toast(r?'Venta actualizada.':'Venta registrada.');
  if(S.tab==='ventas')listVentas();else openTab(S.tab);
  refresh();
 },r?'Guardar cambios':'Registrar venta');
 const upd=()=>{
  const box=$('wBox'),note=$('wNote');if(!box)return;
  box.hidden=true;note.textContent='';
  if(!Dash.Cf||$('ana').hidden||!Dash.D)return;
  const st=nuevo&&(f.querySelector('input[name=orig]:checked')||{}).value==='stock';
  let mName,y,k,cid,tid;
  if(st){const s=stock.find(x=>x.vehiculo_id===+val(f,'stock_id'));if(!s)return;mName=s.modelo;y=s.anio_fabricacion;k=+s.millas||0;cid=s.combustible_id;tid=s.transmision_id}
  else{mName=nameOf(S.cat.mod,+val(f,'modelo_id'));y=+val(f,'anio_fabricacion');k=+val(f,'millas')||0;cid=+val(f,'combustible_id');tid=+val(f,'transmision_id')}
  const mi=Dash.D.models.indexOf(mName);if(mi<0||!(y>=1990))return;
  const fo=(S.cat.com.find(c=>c.id===cid)||{orden:0}).orden,to=(S.cat.tra.find(c=>c.id===tid)||{orden:0}).orden;
  const fd=val(f,'fecha_venta'),av=fd?+fd.slice(0,4):(+val(f,'anio_venta')||Dash.SY);
  const e=Dash.est(mi,y+(Dash.SY-av),k,fo,to);
  if(!isFinite(e)||e<=0)return;
  note.textContent=`Referencia del tasador para este vehículo: ~${F(Math.round(e))} GBP.`;
  const p=+val(f,'precio');
  if(p>0){const dv=p/e-1;if(Math.abs(dv)>C.TOLERANCIA_PRECIO){box.hidden=false;$('wTxt').textContent=`El precio ingresado está ${Math.round(Math.abs(dv)*100)}% ${dv>0?'por encima':'por debajo'} del valor estimado (~${F(Math.round(e))} GBP). Revise el monto. `}}
 };
 f.addEventListener('change',e=>{if(e.target.name==='orig'){$('pStock').hidden=e.target.value!=='stock';$('pVeh').hidden=e.target.value==='stock'}upd()});
 f.addEventListener('input',e=>{if(e.target.id!=='wOk')upd()});
 upd();
}

/* ---------------- Stock y compras ---------------- */
async function tabStock(){
 $('tabBody').innerHTML=`<div class="tool"><p class="lead grow">Vehículos comprados que aún no se venden. Los días en stock se cuentan desde la fecha de compra.</p>${can('editor')?B('nueva','Registrar compra',''):''}</div><div id="slist"><p class="note">Cargando…</p></div>`;
 S.act={
  nueva:()=>formCompra(null),
  editar:r=>formCompra(r),
  vender:r=>formVenta(null,{vehiculo_id:r.vehiculo_id}),
  eliminar:async r=>{
   if(!await confirmar('Eliminar vehículo del stock',`¿Eliminar el vehículo #${r.vehiculo_id} (${E(r.modelo)} ${r.anio_fabricacion}) y su compra? Quedarán marcados como eliminados y podrán restaurarse desde Historial.`,'Eliminar'))return;
   if(await ejecutar(()=>q(sb.rpc('eliminar_registro',{p_tabla:'vehiculos',p_id:r.vehiculo_id})),'Vehículo eliminado.')){tabStock();stockToSim()}
  }
 };
 try{
  const data=await q(sb.from('v_stock').select('*').order('vehiculo_id',{ascending:false}).limit(1000));
  S.rows=data;const tot=data.reduce((a,r)=>a+(+r.costo||0),0);
  $('slist').innerHTML=`<p class="note">${F(data.length)} vehículos en stock · costo total ${F(tot)} GBP${data.length>=1000?' · se muestran los 1,000 más recientes':''}</p>`+grid([
   ['ID',r=>r.vehiculo_id,'n'],['Modelo',r=>E(r.modelo)],['Año',r=>r.anio_fabricacion,'n'],['Millas',r=>F(r.millas),'n'],['Placa / VIN',r=>E(r.placa||r.vin||'—')],
   ['Proveedor',r=>E(r.proveedor||'—')],['Compra',r=>E(r.fecha_compra||'—')],['Costo',r=>F(r.costo),'n'],
   ['Días',r=>r.dias_en_stock==null?'—':(r.dias_en_stock>90?badge(r.dias_en_stock,'no'):r.dias_en_stock),'n'],['Sucursal',r=>E(r.sucursal||'—')]],
   data,can('editor')?()=>B('vender','Vender','')+B('editar','Editar')+(can('admin')?B('eliminar','Eliminar','dan'):''):null);
 }catch(err){$('slist').innerHTML=`<p class="ferr">${E(errMsg(err))}</p>`}
}
function formCompra(r){
 const pros=act(S.cat.pro).filter(p=>p.activo||p.id===r?.proveedor_id);
 openDlg(r?`Editar compra · vehículo #${r.vehiculo_id}`:'Registrar compra de stock',vehFields(r||{})+`<fieldset><legend>Compra</legend><div class="dgrid">
  ${fld('Proveedor',`<select name="proveedor_id">${opt(pros,r?.proveedor_id,'nombre','— Sin proveedor —')}</select>`)}
  ${fld('Fecha de compra',`<input name="fecha_compra" type="date" min="1990-01-01" max="${HOY()}" required value="${E(r?.fecha_compra??HOY())}">`,1)}
  ${fld('Costo de adquisición',`<input name="costo" type="number" min="0.01" step="0.01" required inputmode="decimal" value="${E(r?.costo??'')}">`,1)}
  ${fld('Moneda',monedaSel(r?.moneda))}
  ${fld('Sucursal',sucSel(r?.sucursal_id))}
  ${fld('Notas',`<textarea name="notas" maxlength="500">${E(r?.notas??'')}</textarea>`,0,1)}
  </div></fieldset>`,async f=>{
  const veh=vehData(f);veh.notas=val(f,'notas');
  const c={proveedor_id:val(f,'proveedor_id')||null,fecha_compra:val(f,'fecha_compra'),costo:val(f,'costo'),moneda:val(f,'moneda')||C.MONEDA,sucursal_id:val(f,'sucursal_id')||null};
  if(!/^\d{4}-\d{2}-\d{2}$/.test(c.fecha_compra))throw new Error('Indique la fecha de compra.');
  if(c.fecha_compra>HOY())throw new Error('La fecha de compra no puede ser futura.');
  if(+c.fecha_compra.slice(0,4)<+veh.anio_fabricacion-1)throw new Error('La fecha de compra no puede ser anterior a la fabricación del vehículo.');
  if(!(+c.costo>0))throw new Error('Ingrese un costo mayor a 0.');
  await q(sb.rpc('guardar_compra',{p_vehiculo_id:r?r.vehiculo_id:null,p_vehiculo:veh,p_compra:c}));
  toast(r?'Compra actualizada.':'Compra registrada en el stock.');tabStock();stockToSim();
 },r?'Guardar cambios':'Registrar compra');
}

/* ---------------- Proveedores ---------------- */
const TIPOS={subasta:'Subasta',particular:'Particular',concesionario:'Concesionario',leasing:'Leasing',otro:'Otro'};
async function tabProv(){
 $('tabBody').innerHTML=`<div class="tool"><p class="lead grow">Proveedores de autos usados para el registro de compras.</p>${can('editor')?B('nueva','Nuevo proveedor',''):''}</div><div id="plist"><p class="note">Cargando…</p></div>`;
 S.act={
  nueva:()=>formProv(null),editar:r=>formProv(r),
  eliminar:async r=>{
   if(!await confirmar('Eliminar proveedor',`¿Eliminar el proveedor “${E(r.nombre)}”? Las compras ya registradas lo conservan; podrá restaurarse desde Historial.`,'Eliminar'))return;
   if(await ejecutar(()=>q(sb.rpc('eliminar_registro',{p_tabla:'proveedores',p_id:r.id})),'Proveedor eliminado.')){await loadCat();tabProv()}
  }
 };
 try{
  await loadCat();const data=act(S.cat.pro);S.rows=data;
  $('plist').innerHTML=grid([['Nombre',r=>E(r.nombre)],['ID fiscal',r=>E(r.id_fiscal||'—')],['Tipo',r=>E(TIPOS[r.tipo]||r.tipo)],['Contacto',r=>E(r.contacto||'—')],['Teléfono',r=>E(r.telefono||'—')],['Correo',r=>E(r.email||'—')],['Estado',r=>r.activo?badge('Activo','ok'):badge('Inactivo','no')]],
   data,can('editor')?()=>B('editar','Editar')+(can('admin')?B('eliminar','Eliminar','dan'):''):null);
 }catch(err){$('plist').innerHTML=`<p class="ferr">${E(errMsg(err))}</p>`}
}
function formProv(r){
 openDlg(r?'Editar proveedor':'Nuevo proveedor',`<div class="dgrid">
  ${fld('Nombre o razón social',`<input name="nombre" required maxlength="120" value="${E(r?.nombre??'')}">`,1,1)}
  ${fld('RUC / ID fiscal',`<input name="id_fiscal" maxlength="20" value="${E(r?.id_fiscal??'')}">`)}
  ${fld('Tipo',`<select name="tipo">${Object.entries(TIPOS).map(([k,v])=>`<option value="${k}"${(r?.tipo||'particular')===k?' selected':''}>${v}</option>`).join('')}</select>`,1)}
  ${fld('Contacto',`<input name="contacto" maxlength="80" value="${E(r?.contacto??'')}">`)}
  ${fld('Teléfono',`<input name="telefono" type="tel" maxlength="20" value="${E(r?.telefono??'')}">`)}
  ${fld('Correo',`<input name="email" type="email" maxlength="120" value="${E(r?.email??'')}">`)}
  <label class="chk"><input type="checkbox" name="activo"${r&&!r.activo?'':' checked'}>Activo</label>
  </div>`,async f=>{
  const d={nombre:val(f,'nombre'),id_fiscal:val(f,'id_fiscal')||null,tipo:val(f,'tipo'),contacto:val(f,'contacto')||null,telefono:val(f,'telefono')||null,email:val(f,'email').toLowerCase()||null,activo:f.elements.activo.checked};
  if(!d.nombre)throw new Error('Ingrese el nombre del proveedor.');
  if(d.email&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email))throw new Error('El correo no es válido.');
  if(d.id_fiscal&&!/^[A-Za-z0-9\-]{5,20}$/.test(d.id_fiscal))throw new Error('El RUC / ID fiscal debe tener entre 5 y 20 letras o números.');
  if(d.telefono&&!/^[\d\s+()\-]{6,20}$/.test(d.telefono))throw new Error('El teléfono no es válido.');
  await q(r?sb.from('proveedores').update(d).eq('id',r.id):sb.from('proveedores').insert(d));
  toast(r?'Proveedor actualizado.':'Proveedor creado.');await loadCat();tabProv();
 });
}

/* ---------------- Catálogos (administrador) ---------------- */
const CATS={
 modelos:{t:'Modelos',tabla:'modelos',key:'mod',
  cols:[['Modelo',r=>E(r.nombre)],['Marca',r=>E(nameOf(S.cat.mar,r.marca_id))],['Segmento',r=>E(nameOf(S.cat.seg,r.segmento_id))]],
  form:r=>fld('Nombre del modelo',`<input name="nombre" required maxlength="60" value="${E(r?.nombre??'')}">`,1)+fld('Marca',`<select name="marca_id" required>${opt(act(S.cat.mar),r?.marca_id,'nombre','Elija…')}</select>`,1)+fld('Segmento',`<select name="segmento_id" required>${opt(act(S.cat.seg),r?.segmento_id,'nombre','Elija…')}</select>`,1),
  data:f=>{const d={nombre:val(f,'nombre'),marca_id:+val(f,'marca_id'),segmento_id:+val(f,'segmento_id')};if(!d.nombre)throw new Error('Ingrese el nombre.');if(!d.marca_id||!d.segmento_id)throw new Error('Elija la marca y el segmento.');return d},
  nota:'En los gráficos del dashboard el segmento se asigna por el nombre del modelo (Series 1 a 5, X1 a X7, M/i/Z y Series 6 a 8).'},
 marcas:{t:'Marcas',tabla:'marcas',key:'mar',
  cols:[['Marca',r=>E(r.nombre)],['País',r=>E(r.pais||'—')]],
  form:r=>fld('Nombre',`<input name="nombre" required maxlength="60" value="${E(r?.nombre??'')}">`,1)+fld('País',`<input name="pais" maxlength="60" value="${E(r?.pais??'')}">`),
  data:f=>{const d={nombre:val(f,'nombre'),pais:val(f,'pais')||null};if(!d.nombre)throw new Error('Ingrese el nombre.');return d}},
 sucursales:{t:'Sucursales',tabla:'sucursales',key:'suc',
  cols:[['Sucursal',r=>E(r.nombre)],['Ciudad',r=>E(r.ciudad||'—')],['Dirección',r=>E(r.direccion||'—')],['Estado',r=>r.activo?badge('Activa','ok'):badge('Inactiva','no')]],
  form:r=>fld('Nombre',`<input name="nombre" required maxlength="80" value="${E(r?.nombre??'')}">`,1)+fld('Ciudad',`<input name="ciudad" maxlength="60" value="${E(r?.ciudad??'')}">`)+fld('Dirección',`<input name="direccion" maxlength="160" value="${E(r?.direccion??'')}">`,0,1)+`<label class="chk"><input type="checkbox" name="activo"${r&&!r.activo?'':' checked'}>Activa</label>`,
  data:f=>{const d={nombre:val(f,'nombre'),ciudad:val(f,'ciudad')||null,direccion:val(f,'direccion')||null,activo:f.elements.activo.checked};if(!d.nombre)throw new Error('Ingrese el nombre.');return d}}
};
let catSel='modelos';
async function tabCat(){
 const c=CATS[catSel];
 $('tabBody').innerHTML=`<div class="tool"><div class="sub grow" role="group" aria-label="Catálogo">${Object.entries(CATS).map(([k,v])=>`<button type="button" class="btn sm ${k===catSel?'':'sec'}" data-a="sel_${k}">${v.t}</button>`).join('')}</div>${B('nueva','Agregar','')}</div>${c.nota?`<p class="note">${E(c.nota)}</p>`:''}<div id="clist"><p class="note">Cargando…</p></div>`;
 S.act={nueva:()=>formCat(null),editar:r=>formCat(r),
  eliminar:async r=>{
   if(!await confirmar(`Eliminar ${c.t.toLowerCase()}`,`¿Eliminar “${E(r.nombre)}”? Podrá restaurarse desde Historial.`,'Eliminar'))return;
   if(await ejecutar(()=>q(sb.rpc('eliminar_registro',{p_tabla:c.tabla,p_id:r.id})),'Registro eliminado.')){await loadCat();tabCat()}
  }};
 for(const k in CATS)S.act['sel_'+k]=()=>{catSel=k;tabCat()};
 try{await loadCat();const data=act(S.cat[c.key]);S.rows=data;$('clist').innerHTML=grid(c.cols,data,()=>B('editar','Editar')+B('eliminar','Eliminar','dan'))}
 catch(err){$('clist').innerHTML=`<p class="ferr">${E(errMsg(err))}</p>`}
}
function formCat(r){
 const c=CATS[catSel];
 openDlg(`${r?'Editar':'Agregar'} · ${c.t}`,`<div class="dgrid">${c.form(r)}</div>`,async f=>{
  const d=c.data(f);
  await q(r?sb.from(c.tabla).update(d).eq('id',r.id):sb.from(c.tabla).insert(d));
  toast('Catálogo actualizado.');await loadCat();tabCat();
 });
}

/* ---------------- Usuarios (administrador) ---------------- */
async function tabUsers(){
 $('tabBody').innerHTML=`<p class="lead">Para dar acceso a alguien, compártale el enlace de esta página: debe crear su cuenta y confirmar su correo. Aparecerá aquí como <b>Lector inactivo</b> hasta que usted lo active.</p><div id="ulist"><p class="note">Cargando…</p></div>`;
 S.act={guardar:async(r,b)=>{
  const tr=b.closest('tr'),rol=tr.querySelector('select').value,activo=tr.querySelector('input[type=checkbox]').checked;
  if(rol===r.rol&&activo===r.activo){toast('No hay cambios.');return}
  const yo=r.id===S.perfil.id;
  if(yo&&(rol!=='admin'||!activo)&&!await confirmar('Cambiar su propio acceso','Está quitándose permisos de administrador. Al guardar, perderá acceso a esta sección.','Continuar'))return;
  if(await ejecutar(()=>q(sb.from('perfiles').update({rol,activo}).eq('id',r.id)),'Usuario actualizado.')){if(yo)location.reload();else tabUsers()}
 }};
 try{
  const data=await q(sb.from('perfiles').select('*').order('creado_en'));S.rows=data;
  $('ulist').innerHTML=grid([['Correo',r=>E(r.email)],['Nombre',r=>E(r.nombre||'—')],
   ['Rol',r=>`<select aria-label="Rol de ${E(r.email)}">${Object.entries(ROLES).map(([k,v])=>`<option value="${k}"${r.rol===k?' selected':''}>${v}</option>`).join('')}</select>`],
   ['Activo',r=>`<input type="checkbox" aria-label="Activo" style="width:20px;height:20px"${r.activo?' checked':''}>`],['Registrado',r=>E(fdt(r.creado_en))]],
   data,()=>B('guardar','Guardar',''));
 }catch(err){$('ulist').innerHTML=`<p class="ferr">${E(errMsg(err))}</p>`}
}

/* ---------------- Historial (administrador) ---------------- */
const TBL={ventas:'Ventas',vehiculos:'Vehículos',compras_stock:'Compras',proveedores:'Proveedores',modelos:'Modelos',marcas:'Marcas',sucursales:'Sucursales',perfiles:'Usuarios',lotes_importacion:'Importaciones',monedas:'Monedas',segmentos:'Segmentos',combustibles:'Combustibles',transmisiones:'Transmisiones'};
const ACC={CREAR:['Creó','ok'],MODIFICAR:['Modificó',''],ELIMINAR:['Eliminó','no'],RESTAURAR:['Restauró','ok'],IMPORTAR:['Importó',''],BORRAR_FISICO:['Borró','no']};
const RESTAURABLE=['ventas','vehiculos','proveedores','modelos','marcas','sucursales'];
const OCULTOS=['actualizado_en','actualizado_por','creado_en','creado_por','eliminado_en','eliminado_por','id'];
function diff(r){
 const a=r.datos_antes||{},d=r.datos_despues||{};
 if(r.accion==='MODIFICAR'){const ch=Object.keys(d).filter(k=>!OCULTOS.includes(k)&&JSON.stringify(a[k])!==JSON.stringify(d[k]));return ch.map(k=>`${k}: ${a[k]??'∅'} → ${d[k]??'∅'}`).join('; ')||'(sin cambios visibles)'}
 if(r.accion==='IMPORTAR')return `${d.archivo} · ${d.modo} · ${d.insertadas} insertadas, ${d.rechazadas} rechazadas${d.ventas_reemplazadas?`, ${d.ventas_reemplazadas} reemplazadas`:''}`;
 const o=r.accion==='CREAR'?d:a;return Object.keys(o).filter(k=>!OCULTOS.includes(k)&&o[k]!=null).slice(0,6).map(k=>`${k}: ${o[k]}`).join('; ');
}
async function tabHist(){
 const H=S.hist;
 $('tabBody').innerHTML=`<div class="tool">
  <label class="f">Tabla<select id="ht"><option value="">Todas</option>${Object.entries(TBL).map(([k,v])=>`<option value="${k}"${H.tabla===k?' selected':''}>${v}</option>`).join('')}</select></label>
  <label class="f">Acción<select id="ha"><option value="">Todas</option>${Object.entries(ACC).map(([k,v])=>`<option value="${k}"${H.accion===k?' selected':''}>${v[0]}</option>`).join('')}</select></label>
  <p class="note grow">Se muestran los 200 cambios más recientes. Las importaciones se registran como un solo evento.</p></div>
  <div id="hlist"><p class="note">Cargando…</p></div>
  <h3 style="margin-top:24px">Importaciones</h3><div id="llist"><p class="note">Cargando…</p></div>`;
 $('ht').onchange=()=>{H.tabla=$('ht').value;tabHist()};$('ha').onchange=()=>{H.accion=$('ha').value;tabHist()};
 S.act={
  restaurar:async r=>{if(await ejecutar(()=>q(sb.rpc('eliminar_registro',{p_tabla:r.tabla,p_id:+r.registro_id,p_restaurar:true})),'Registro restaurado.')){await loadCat();tabHist();refresh()}},
  deshacer:async(r,b)=>{
   const l=S.lotes[+b.dataset.l];if(!l)return;
   const txt=l.modo==='reemplazar'?`Se eliminarán las ${F(l.filas_insertadas)} ventas de “${E(l.archivo)}” y se restaurarán las ventas que esa importación reemplazó.`:`Se eliminarán las ${F(l.filas_insertadas)} ventas importadas desde “${E(l.archivo)}”.`;
   if(!await confirmar('Deshacer importación',txt,'Deshacer',true,'DESHACER'))return;
   if(await ejecutar(()=>q(sb.rpc('deshacer_importacion',{p_lote:l.id})),'Importación deshecha.')){tabHist();refresh()}
  }
 };
 try{
  let qq=sb.from('auditoria').select('*').order('id',{ascending:false}).limit(200);
  if(H.tabla)qq=qq.eq('tabla',H.tabla);if(H.accion)qq=qq.eq('accion',H.accion);
  const data=await q(qq);S.rows=data;
  $('hlist').innerHTML=grid([['Fecha',r=>E(fdt(r.fecha))],['Usuario',r=>E(r.usuario_email||'sistema')],['Acción',r=>badge(...(ACC[r.accion]||[r.accion]))],['Tabla',r=>E(TBL[r.tabla]||r.tabla)],['Registro',r=>E(r.registro_id),'n'],['Detalle',r=>`<span class="diff">${E(diff(r))}</span>`]],
   data,r=>r.accion==='ELIMINAR'&&RESTAURABLE.includes(r.tabla)?B('restaurar','Restaurar'):'');
  const lotes=await q(sb.from('lotes_importacion').select('*').order('id',{ascending:false}).limit(30));S.lotes=lotes;
  $('llist').innerHTML=lotes.length?`<div class="scroll"><table class="grid"><thead><tr><th>Fecha</th><th>Archivo</th><th>Modo</th><th class="n">Leídas</th><th class="n">Insertadas</th><th class="n">Rechazadas</th><th class="n">Acciones</th></tr></thead><tbody>${lotes.map((l,i)=>`<tr><td>${E(fdt(l.fecha))}</td><td>${E(l.archivo)}</td><td>${badge(l.modo)}</td><td class="n">${F(l.filas_leidas)}</td><td class="n">${F(l.filas_insertadas)}</td><td class="n">${F(l.filas_rechazadas)}</td><td><div class="acts">${l.modo!=='historico'&&!l.deshecho_en?`<button type="button" class="btn sm dan" data-a="deshacer" data-l="${i}">Deshacer</button>`:(l.deshecho_en?badge('Deshecha','no'):'')}</div></td></tr>`).join('')}</tbody></table></div>`:'<p class="note">Sin importaciones.</p>';
 }catch(err){$('hlist').innerHTML=`<p class="ferr">${E(errMsg(err))}</p>`}
}

/* ---------------- Importación de archivos ---------------- */
function loadXLSX(){return window.XLSX?Promise.resolve():new Promise((ok,ko)=>{const sc=document.createElement('script');sc.src='https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';sc.onload=ok;sc.onerror=()=>ko(new Error('No se pudo cargar el lector de Excel. Pruebe guardando el archivo como CSV.'));document.head.appendChild(sc)})}
$('btnImp').onclick=()=>$('file').click();
$('file').onchange=e=>{handleFile(e.target.files[0]);e.target.value=''};
document.addEventListener('dragover',e=>{if(can('editor')){e.preventDefault();document.body.classList.add('drag')}});
document.addEventListener('dragleave',e=>{if(!e.relatedTarget)document.body.classList.remove('drag')});
document.addEventListener('drop',e=>{if(!can('editor'))return;e.preventDefault();document.body.classList.remove('drag');handleFile(e.dataTransfer.files[0])});
async function handleFile(file){
 if(!file||!can('editor'))return;
 if(file.size>20e6){toast('El archivo supera 20 MB.',true);return}
 if(!/\.(csv|txt|xlsx|xls)$/i.test(file.name)){toast('Formato no admitido. Use CSV o Excel.',true);return}
 try{
  toast('Leyendo '+file.name+'…');let table;
  if(/\.xlsx?$/i.test(file.name)){await loadXLSX();const wb=XLSX.read(await file.arrayBuffer(),{type:'array'});table=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true,defval:''})}
  else table=Dash.parseDelim(await file.text());
  const d=Dash.fromTable(table,file.name,1);
  const rows=d.rows.p.map((p,i)=>({modelo:d.models[d.rows.m[i]],anio:d.rows.y[i],precio:p,millas:d.rows.k[i],
   combustible:d.rows.f[i]>=0?Dash.FUELS[d.rows.f[i]]:null,transmision:d.rows.t[i]>=0?Dash.TRANS[d.rows.t[i]]:null,cilindrada:d.rows.e[i]||null}));
  if(rows.length>50000)throw new Error('El archivo tiene más de 50,000 ventas. Divídalo en partes.');
  const known=new Set(act(S.cat.mod).map(m=>m.nombre.toLowerCase())),nuevos=d.models.filter(m=>!known.has(m.toLowerCase()));
  const f=openDlg('Importar ventas',`<p><b>${E(file.name)}</b>: ${F(rows.length)} ventas válidas${d.dup?` · ${F(d.dup)} filas repetidas omitidas`:''}${d.bad?` · ${F(d.bad)} filas sin modelo, año o precio válidos omitidas`:''}.</p>
   ${nuevos.length?(can('admin')?`<p class="warn">Se crearán ${nuevos.length} modelo(s) nuevo(s): ${E(nuevos.join(', '))}.</p>`:`<p class="warn">Modelos no registrados: ${E(nuevos.join(', '))}. Esas filas se rechazarán; pida a un administrador que los cree en Catálogos.</p>`):''}
   <div class="dgrid">${fld('Año de venta de estas filas',`<input name="anio_venta" type="number" min="1990" max="${YMAX()}" step="1" required value="${E(S.anio||new Date().getFullYear())}">`,1)}
   ${fld('Modo',`<select name="modo"><option value="agregar">Agregar a las ventas existentes</option>${can('admin')?'<option value="reemplazar">Reemplazar todas las ventas actuales</option>':''}</select>`,1)}</div>
   <div class="warn" id="repW" hidden>Todas las ventas actuales quedarán marcadas como eliminadas (no se borran; se puede deshacer desde Historial).${fld('Escriba REEMPLAZAR para confirmar','<input name="conf" autocomplete="off">',1)}</div>
   <p class="note">La importación es todo o nada: si ocurre un error, no se graba ninguna fila.</p>`,async f=>{
   const av=+val(f,'anio_venta'),modo=val(f,'modo');
   if(!(Number.isInteger(av)&&av>=1990&&av<=YMAX()))throw new Error('Indique un año de venta válido.');
   if(modo==='reemplazar'&&val(f,'conf')!=='REEMPLAZAR')throw new Error('Escriba REEMPLAZAR para confirmar el reemplazo.');
   $('dOk').textContent='Importando…';
   for(const r of rows)r.anio_venta=av;
   const res=await q(sb.rpc('importar_ventas',{p_archivo:file.name,p_modo:modo,p_filas:rows}));
   S.anio=av;await loadCat();refresh();if(S.tab==='ventas'){S.ventas.anio='';}openTab(S.tab);
   setTimeout(()=>resultado(res),0);
  },'Importar');
  f.elements.modo.onchange=()=>{$('repW').hidden=f.elements.modo.value!=='reemplazar'};
 }catch(err){toast('No se pudo leer el archivo: '+errMsg(err),true)}
}
function resultado(r){
 openDlg('Importación terminada',`<p><b>${F(r.insertadas)}</b> ventas insertadas de ${F(r.leidas)} filas${r.reemplazadas?` · ${F(r.reemplazadas)} ventas anteriores reemplazadas`:''}.</p>
  ${r.rechazadas?`<p class="warn">${F(r.rechazadas)} filas rechazadas${r.detalle.length<r.rechazadas?` (se muestran ${r.detalle.length})`:''}:</p><div class="scroll" style="max-height:240px"><table><thead><tr><th class="n">Fila</th><th>Motivo</th></tr></thead><tbody>${r.detalle.map(x=>`<tr><td class="n">${x.fila}</td><td>${E(x.error)}</td></tr>`).join('')}</tbody></table></div>`:''}`,null);
 $('dCancel').textContent='Cerrar';
}

/* ---------------- Inicio ---------------- */
setMode('in');
const h=new URLSearchParams(location.hash.slice(1));
if(h.get('error_description')){lmsg(decodeURIComponent(h.get('error_description')).replace(/\+/g,' ')+'. Solicite un nuevo enlace.','err');history.replaceState(null,'',location.pathname)}
if(h.get('type')==='recovery'){recovering=true;show('vRecov')}else start();
})();
