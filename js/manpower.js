'use strict';

const mpDay = /^\d{4}-\d{2}-\d{2}$/;
function mpDate(value) {
  if (!mpDay.test(value)) throw new Error('Elige una fecha válida.');
  const d = new Date(value + 'T12:00:00Z');
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== value) throw new Error('Elige una fecha válida.');
  return d;
}
function mpPlus(value, days) {
  const d = mpDate(value);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0,10);
}
function mpDays(from, to, weekdays = false) {
  const a = mpDate(from), b = mpDate(to);
  const length = Math.round((b-a)/86400000) + 1;
  if (length < 1 || length > 31) throw new Error('Selecciona un período de 1 a 31 días.');
  return Array.from({length}, (_,i) => mpPlus(from,i)).filter(d => !weekdays || ![0,6].includes(mpDate(d).getUTCDay()));
}
function mpToday(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Malta',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(p=>[p.type,p.value]));
  return parts.year+'-'+parts.month+'-'+parts.day;
}
function mpMaps(address) {
  if (!String(address||'').trim()) return null;
  const url = new URL('https://www.google.com/maps/search/');
  url.searchParams.set('api','1'); url.searchParams.set('query',String(address).trim()); return url.href;
}
function mpFormat(day) {
  return new Intl.DateTimeFormat('es',{weekday:'long',day:'numeric',month:'short',timeZone:'UTC'}).format(mpDate(day));
}

async function startManpower(client) {
  const $ = id=>document.getElementById('mp-'+id);
  const node=(tag,value='')=>{const el=document.createElement(tag);el.textContent=value;return el;};
  const alertText=(message='')=>{$('message').textContent=message;};
  const actual=(response)=>{if(response.error) throw response.error;return response.data;};
  const key=(row)=>row.worker_id+'|'+row.work_day;
  const activeProfile=async id=>actual(await client.from('profiles').select('id,status,role,is_owner').eq('id',id).maybeSingle());
  const owner=profile=>profile?.status==='activo' && profile.role==='admin' && profile.is_owner===true;
  const pageSize=500;
  async function allPages(query) {
    const rows=[];
    for (let offset=0;;offset+=pageSize) {
      const part=actual(await query().range(offset,offset+pageSize-1))||[];
      rows.push(...part);
      if(part.length<pageSize)return rows;
    }
  }

  let version=0;
  let signedId=null;
  client.auth.onAuthStateChange((event,session)=>{
    if (event==='SIGNED_OUT'||(signedId&&session?.user?.id&&session.user.id!==signedId)) {
      version++;
      $('worker').hidden=true;$('days').replaceChildren();$('owner').hidden=true;$('rows').replaceChildren();
      alertText('La sesión terminó. Vuelve a SiteOrders para entrar.');
    }
  });

  async function showWorker() {
    const tick=version, today=mpToday();
    $('title').textContent='Mi programación';
    const last=actual(await client.from('manpower_published').select('work_day').eq('worker_id',signedId)
      .gte('work_day',today).order('work_day',{ascending:false}).limit(1).maybeSingle())?.work_day;
    if(tick!==version)return;
    $('worker').hidden=false;
    $('period').textContent=last?'Último día publicado: '+mpFormat(last):'Todavía no tienes días publicados.';
    let from=today;
    async function addDays(){
      const cap=mpPlus(from,30), end=last&&last<cap?last:last?cap:today;
      const rows=last?actual(await client.from('manpower_published').select('work_day,project_code,project_name,site_address').eq('worker_id',signedId)
        .gte('work_day',from).lte('work_day',end).order('work_day'))||[]:[];
      if(tick!==version)return;
      const byDay=new Map(rows.map(row=>[row.work_day,row]));
      for(const day of mpDays(from,end)){
        const row=byDay.get(day);
        const box=node('article');box.className='mp-day';
        box.append(node('h2',(day===today?'Hoy · ':'')+mpFormat(day)),node('p',row?[row.project_code,row.project_name].filter(Boolean).join(' · '):'Por confirmar'));
        if(row?.site_address){
          box.append(node('p',row.site_address));
          const link=node('a','Cómo llegar');link.href=mpMaps(row.site_address);link.target='_blank';link.rel='noopener noreferrer';box.append(link);
        }
        $('days').append(box);
      }
      from=mpPlus(end,1);
      $('more').hidden=!last||from>last;
    }
    $('more').onclick=async ()=>{const b=$('more');b.disabled=true;try{await addDays()}catch{alertText('No se pudieron cargar más días. Vuelve a intentar.')}finally{b.disabled=false}};
    await addDays();
    if(tick===version)alertText();
  }

  async function showOwner(){
    $('title').textContent='Programación del personal';
    const tick=version, today=mpToday();
    $('from').value=today;$('to').value=mpPlus(today,6);
    const [people,projects]=await Promise.all([
      allPages(()=>client.from('profiles').select('id,full_name,role').eq('status','activo').order('full_name').order('id')),
      allPages(()=>client.from('proyectos').select('id,codigo,nombre').order('codigo').order('id'))
    ]);
    if(tick!==version)return;
    const peopleById=new Map(people.map(p=>[p.id,p]));
    const projectById=new Map(projects.map(p=>[String(p.id),p]));
    $('project').replaceChildren(new Option('Selecciona una obra',''),new Option('Quitar asignación publicada','cancel'),...projects.map(p=>new Option([p.codigo,p.nombre].filter(Boolean).join(' · '),String(p.id))));
    $('people').replaceChildren(...people.map(p=>{
      const label=node('label'),check=node('input');check.type='checkbox';check.value=p.id;
      label.append(check,node('span',p.full_name||'Usuario sin nombre'));return label;
    }));
    $('owner').hidden=false;
    const accessPerson=$('access-person');
    const accessMode=$('access-mode');
    try {
      const currentModes=actual(await client.rpc('get_workforce_access_for_owner'))||[];
      const modes=new Map(currentModes.map(row=>[row.worker_id,row.access_mode]));
      accessPerson.replaceChildren(new Option('Selecciona un empleado',''), ...people.filter(p=>['worker','encargado'].includes(p.role)).map(p=>new Option(p.full_name||'Usuario sin nombre',p.id)));
      accessPerson.onchange=()=>{accessMode.value=modes.get(accessPerson.value)||'';};
      $('access-form').onsubmit=async e=>{
        e.preventDefault();
        const person=accessPerson.value, mode=accessMode.value;
        if(!person||!['schedule','materials'].includes(mode))return;
        const button=e.currentTarget.querySelector('button');button.disabled=true;
        try{
          const newMode=actual(await client.rpc('set_workforce_access',{p_worker_id:person,p_materials:mode==='materials'}));
          if(tick!==version)return;
          modes.set(person,newMode);alertText('Permiso guardado para '+(peopleById.get(person)?.full_name||'el empleado')+'.');
        }catch{alertText('No se pudo guardar el permiso.');}
        finally{button.disabled=false;}
      };
    } catch { $('access-form').hidden=true; }
    let review=null, reviewVersion=0, busy=false;
    const selectedRange=()=>[$('from').value,$('to').value];
    const changed=()=>{review=null;reviewVersion++;$('publish').disabled=true;$('rows').replaceChildren();$('review').textContent='Actualiza la vista para revisar este período.';};
    $('from').onchange=changed;$('to').onchange=changed;
    async function refresh(){
      const [from,to]=selectedRange();mpDays(from,to);
      const n=++reviewVersion;
      $('publish').disabled=true; review=null;
      const period=(name,columns)=>()=>client.from(name).select(columns).gte('work_day',from).lte('work_day',to).order('work_day').order('worker_id');
      const [drafts,live]=await Promise.all([
        allPages(period('manpower_draft','worker_id,work_day,project_id')),
        allPages(period('manpower_published','worker_id,work_day,project_code,project_name'))
      ]);
      if(tick!==version||n!==reviewVersion)return;
      const draftByKey=new Map(drafts.map(r=>[key(r),r])), liveByKey=new Map(live.map(r=>[key(r),r]));
      const keys=[...new Set([...draftByKey.keys(),...liveByKey.keys()])].sort((a,b)=>a.split('|')[1].localeCompare(b.split('|')[1])||(peopleById.get(a.split('|')[0])?.full_name||'').localeCompare(peopleById.get(b.split('|')[0])?.full_name||''));
      $('rows').replaceChildren(...keys.map(k=>{
        const d=draftByKey.get(k), l=liveByKey.get(k), r=d||l, p=d&&projectById.get(String(d.project_id));
        const tr=node('tr');
        tr.append(node('td',mpFormat(r.work_day)),node('td',peopleById.get(r.worker_id)?.full_name||'Cuenta no activa'),
          node('td',l?[l.project_code,l.project_name].filter(Boolean).join(' · '):'—'),
          node('td',!d?'—':p?[p.codigo,p.nombre].filter(Boolean).join(' · '):'Quitar asignación'));
        return tr;
      }));
      review={from,to,count:drafts.length};$('review').textContent=drafts.length+' cambios pendientes de publicar.';$('publish').disabled=!drafts.length;
    }
    async function safely(work){
      if(busy||tick!==version)return;
      busy=true;alertText('Trabajando…');
      try{await work();if($('message').textContent==='Trabajando…')alertText();}
      catch(error){alertText(error?.code==='42501'?'Tu cuenta no tiene permiso para esta acción.':error instanceof Error?error.message:'No se pudo completar la operación. Vuelve a intentar.');}
      finally{busy=false;}
    }
    $('refresh').onclick=()=>safely(refresh);
    $('form').onsubmit=e=>{
      e.preventDefault();
      return safely(async ()=>{
        const ids=[...$('people').querySelectorAll('input:checked')].map(e=>e.value);
        if(!ids.length)throw new Error('Selecciona al menos una persona.');
        const project=$('project').value, [from,to]=selectedRange(), days=mpDays(from,to,$('weekdays').checked);
        if(!days.length)throw new Error('No hay días laborables en el período.');
        if(project!=='cancel'&&!projectById.has(project))throw new Error('Selecciona una obra.');
        const rows=ids.flatMap(worker_id=>days.map(work_day=>({worker_id,work_day,project_id:project==='cancel'?null:Number(project)})));
        actual(await client.from('manpower_draft').upsert(rows,{onConflict:'worker_id,work_day'}));
        await refresh();alertText('Borrador guardado. El equipo aún no ve estos cambios.');
      });
    };
    $('publish').onclick=()=>safely(async ()=>{
      const [from,to]=selectedRange();
      if(!review?.count||review.from!==from||review.to!==to)throw new Error('Revisa el período antes de publicar.');
      if(!window.confirm('¿Publicar los cambios del '+from+' al '+to+'?'))return;
      const count=actual(await client.rpc('publish_manpower_range',{p_from:from,p_to:to}));
      await refresh();alertText(count+' cambios publicados.');
    });
    try{await refresh();alertText()}catch{alertText('La programación todavía no está habilitada en este entorno.');}
  }

  try{
    const response=await client.auth.getUser();
    signedId=response.data?.user?.id||null;
    if(!signedId){alertText('Inicia sesión en SiteOrders y vuelve a abrir esta ventana.');return;}
    const tick=version, profile=await activeProfile(signedId);
    if(tick!==version)return;
    if(profile?.status!=='activo'){alertText('Tu cuenta debe estar activa para ver la programación.');return;}
    if(!owner(profile)){
      const mode=typeof client.rpc==='function'?await client.rpc('get_my_workforce_access'):{data:null};
      if(tick!==version)return;
      if(mode.data==='schedule')$('orders-link').hidden=true;
    }
    await (owner(profile)?showOwner():showWorker());
  }catch{alertText('No se pudo cargar la programación. Vuelve a SiteOrders y comprueba tu sesión.');}
}

if(typeof window!=='undefined') {
  if(window.supabase) startManpower(window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY));
  else document.getElementById('mp-message').textContent='No se pudo conectar. Comprueba tu conexión y recarga.';
}
if(typeof module!=='undefined')module.exports={mpDate,mpPlus,mpDays,mpToday,mpMaps};
