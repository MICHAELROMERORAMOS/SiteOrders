'use strict';

const mpDay = /^\d{4}-\d{2}-\d{2}$/;
function mpDate(value) {
  if (!mpDay.test(value)) throw new Error('Choose a valid date.');
  const d = new Date(value + 'T12:00:00Z');
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== value) throw new Error('Choose a valid date.');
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
  if (length < 1 || length > 31) throw new Error('Choose a date range of 1 to 31 days.');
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
  return new Intl.DateTimeFormat('en-GB',{weekday:'long',day:'numeric',month:'short',timeZone:'UTC'}).format(mpDate(day));
}

function mpPeriod(anchor,mode,weekend=false){
  const d=mpDate(anchor);
  if(mode==='month'){
    const from=anchor.slice(0,7)+'-01';
    const to=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).toISOString().slice(0,10);
    return {from,to,days:mpDays(from,to),offset:(mpDate(from).getUTCDay()+6)%7};
  }
  const from=mpPlus(anchor,-((d.getUTCDay()+6)%7)),to=mpPlus(from,weekend?6:4);
  return {from,to,days:mpDays(from,to),offset:0};
}
function mpPeriodMove(anchor,mode,direction){
  const d=mpDate(anchor);
  if(mode==='month')return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+direction,1)).toISOString().slice(0,10);
  return mpPlus(anchor,direction*7);
}
function mpRosterRows(rows,person,site){
  return rows.filter(r=>(!person||r.person_key===person)&&(!site||r.site_key===site));
}

const mpThemeChoices=Object.freeze(["orange","ocean","forest","violet","slate","midnight","charcoal","light","teal","aubergine"]);
function mpTheme(value){return mpThemeChoices.includes(value)?value:'orange';}
async function startManpower(client) {
  const $ = id=>document.getElementById('mp-'+id);
  const node=(tag,value='')=>{const el=document.createElement(tag);el.textContent=value;return el;};
  const alertText=(message='')=>{$('message').textContent=message;};
  const actual=(response)=>{if(response.error) throw response.error;return response.data;};
  const key=(row)=>row.worker_id+'|'+row.work_day;
  const activeProfile=async id=>actual(await client.from('profiles').select('id,status,role,is_owner,document_theme').eq('id',id).maybeSingle());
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
      delete document.documentElement.dataset.soTheme;
      $('worker').hidden=true;$('days').replaceChildren();$('owner').hidden=true;$('rows').replaceChildren();$('viewer').hidden=true;$('view-rows').replaceChildren();$('import-rows').replaceChildren();$('import-calendar').replaceChildren();$('import-count').textContent='';$('import-person').replaceChildren();$('import-site').replaceChildren();$('import-phone').textContent='';
      alertText('Your session ended. Go back to SiteOrders to sign in.');
    }
  });

  async function showWorker() {
    const tick=version, today=mpToday();
    $('title').textContent='My Schedule';
    const last=actual(await client.from('manpower_published').select('work_day').eq('worker_id',signedId)
      .gte('work_day',today).order('work_day',{ascending:false}).limit(1).maybeSingle())?.work_day;
    if(tick!==version)return;
    $('worker').hidden=false;
    $('period').textContent=last?'Scheduled through: '+mpFormat(last):'No assignments have been published for you yet.';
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
        box.append(node('h2',(day===today?'Today · ':'')+mpFormat(day)),node('p',row?[row.project_code,row.project_name].filter(Boolean).join(' · '):'To be confirmed'));
        if(row?.site_address){
          box.append(node('p',row.site_address));
          const link=node('a','Directions');link.href=mpMaps(row.site_address);link.target='_blank';link.rel='noopener noreferrer';box.append(link);
        }
        $('days').append(box);
      }
      from=mpPlus(end,1);
      $('more').hidden=!last||from>last;
    }
    $('more').onclick=async ()=>{const b=$('more');b.disabled=true;try{await addDays()}catch{alertText('Could not load more days. Please try again.')}finally{b.disabled=false}};
    await addDays();
    if(tick===version)alertText();
  }

  async function showViewer(){
    $('title').textContent='Staff Schedule';
    const tick=version, today=mpToday();
    let request=0;
    $('view-from').value=today;$('view-to').value=mpPlus(today,6);
    $('viewer').hidden=false;
    const load=async ()=>{
      const n=++request;
      $('view-rows').replaceChildren();$('view-count').textContent='';
      try{
        const from=$('view-from').value,to=$('view-to').value;
        mpDays(from,to);
        const rows=await allPages(()=>client.rpc('get_staff_published_schedule',{p_from:from,p_to:to}));
        if(tick!==version||n!==request)return;
        $('view-rows').replaceChildren(...rows.map(r=>{
          const tr=node('tr');
          tr.append(node('td',mpFormat(r.work_day)),node('td',r.full_name||'Unnamed employee'),
            node('td',[r.project_code,r.project_name].filter(Boolean).join(' · ')));
          return tr;
        }));
        $('view-count').textContent=rows.length?rows.length+' published assignments.':'No published assignments for your projects in this range.';
        alertText();
      }catch(error){if(tick===version&&n===request)alertText(error instanceof Error?error.message:'Could not load the published schedule.');}
    };
    $('view-form').onsubmit=e=>{e.preventDefault();return load();};
    await load();
  }

  function setupImported(tick,today){
    const panel=$('imported'), info=$('import-info'), count=$('import-count'), anchor=$('import-anchor');
    const person=$('import-person'),site=$('import-site'),calendar=$('import-calendar'),detail=$('import-rows');
    const week=$('import-week'),month=$('import-month'),weekend=$('import-weekend'),prev=$('import-prev'),next=$('import-next');
    const phone=$('import-phone'),title=$('import-period');
    const rangeDate=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
    const monthName=new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'});
    let summary=null,initialising=false,mode='week',selected=null,rows=[], request=0,contactRequest=0;
    function draw(range){
      const visible=mpRosterRows(rows,person.value,site.value),byDay=new Map();
      for(const row of visible){
        if(!byDay.has(row.work_day))byDay.set(row.work_day,[]);
        byDay.get(row.work_day).push(row);
      }
      const valid=range.days.filter(day=>day>=summary.first_day&&day<=summary.last_day);
      if(!valid.includes(selected))selected=valid.includes(anchor.value)?anchor.value:valid[0];
      const labels=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].slice(0,mode==='week'&&!weekend.checked?5:7);
      const grid=node('div');grid.className='mp-cal';grid.style.setProperty('--days',String(labels.length));
      for(const label of labels){const h=node('span',label);h.className='mp-cal-head';grid.append(h);}
      for(let i=0;i<range.offset;i++)grid.append(node('span'));
      for(const day of range.days){
        const entries=byDay.get(day)||[], real=entries.filter(row=>row.site_kind==='project').length;
        const b=node('button');b.type='button';b.className='mp-cal-day';b.disabled=!valid.includes(day);
        b.setAttribute('aria-pressed',String(day===selected));
        b.setAttribute('aria-label',mpFormat(day)+': '+real+' people on projects; '+(entries.length-real)+' other entries');
        b.append(node('strong',String(Number(day.slice(-2)))),node('span',real?String(real):entries.length?'•':''));
        b.onclick=()=>{selected=day;draw(range);calendar.querySelector('[aria-pressed="true"]')?.focus();};
        grid.append(b);
      }
      calendar.replaceChildren(grid);
      count.textContent=visible.length+' entries matching your filters. Calendar numbers show people assigned to projects.';
      detail.replaceChildren();
      if(!selected)return;
      const entries=byDay.get(selected)||[];
      detail.append(node('h3',mpFormat(selected)));
      if(!entries.length){detail.append(node('p','No entries match this day and filters.'));return;}
      const grouped=new Map();
      for(const row of entries){
        if(!grouped.has(row.site_key))grouped.set(row.site_key,[]);
        grouped.get(row.site_key).push(row);
      }
      const groups=node('div');groups.className='mp-day-groups';
      const sorted=[...grouped.values()].sort((a,b)=>(a[0].site_kind==='project'?0:1)-(b[0].site_kind==='project'?0:1)||a[0].site_name.localeCompare(b[0].site_name));
      for(const group of sorted){
        const card=node('section');card.className='mp-day-group';
        const list=node('ul');
        for(const row of group)list.append(node('li',row.employee));
        card.append(node('h4',group[0].site_name+' · '+group.length),list);groups.append(card);
      }
      detail.append(groups);
    }
    const compute=()=>mpPeriod(anchor.value,mode,weekend.checked);
    const intersects=range=>range.to>=summary.first_day&&range.from<=summary.last_day;
    const clamp=d=>d<summary.first_day?summary.first_day:d>summary.last_day?summary.last_day:d;
    let displayed=null;
    async function load(){
      if(!summary||tick!==version||!anchor.value)return;
      const range=compute(), n=++request;
      week.setAttribute('aria-pressed',String(mode==='week'));month.setAttribute('aria-pressed',String(mode==='month'));
      $('import-weekend-label').hidden=mode!=='week';
      prev.disabled=!intersects(mpPeriod(mpPeriodMove(anchor.value,mode,-1),mode,weekend.checked));
      next.disabled=!intersects(mpPeriod(mpPeriodMove(anchor.value,mode,1),mode,weekend.checked));
      title.textContent=mode==='month'?monthName.format(mpDate(range.from)):rangeDate.formatRange(mpDate(range.from),mpDate(range.to));
      displayed=null;calendar.replaceChildren();detail.replaceChildren();count.textContent='Loading…';
      try{
        const result=await allPages(()=>client.rpc('get_imported_manpower_range',{p_from:range.from,p_to:range.to,p_person:null,p_site:null}));
        if(tick!==version||n!==request)return;
        displayed=range;rows=result;draw(range);
      }catch{if(tick===version&&n===request)count.textContent='Could not load this period. Pick a date to try again.';}
    }
    function selectMode(value){if(mode===value)return;mode=value;if(selected)anchor.value=selected;return load();}
    function step(direction){anchor.value=clamp(mpPeriodMove(anchor.value,mode,direction));selected=null;return load();}
    week.onclick=()=>selectMode('week');month.onclick=()=>selectMode('month');
    prev.onclick=()=>step(-1);next.onclick=()=>step(1);
    weekend.onchange=()=>load();anchor.onchange=()=>{if(anchor.value)anchor.value=clamp(anchor.value);selected=anchor.value;return load();};
    site.onchange=()=>{if(displayed)draw(displayed);};
    person.onchange=async ()=>{
      if(displayed)draw(displayed);
      const id=person.value, n=++contactRequest;
      phone.textContent='';
      if(!id)return;
      try{
        const number=actual(await client.rpc('get_imported_staff_contact',{p_person:id}));
        if(tick===version&&n===contactRequest)phone.textContent=number?'Contact number: '+number:'No contact number in the source workbook.';
      }catch{if(tick===version&&n===contactRequest)phone.textContent='Could not load the contact number.';}
    };
    $('import-clear').onclick=()=>{person.value='';site.value='';return person.onchange();};
    panel.hidden=false;
    panel.ontoggle=async ()=>{
      if(!panel.open||summary||initialising||tick!==version)return;
      initialising=true;info.textContent='Loading imported schedule…';
      try{
        const data=actual(await client.rpc('get_imported_manpower_summary'));
        if(tick!==version)return;
        if(!data.first_day){info.textContent='No schedule has been imported.';return;}
        summary=data;
        info.textContent=data.people.length+' people · '+data.entries+' entries · '+data.first_day+' to '+data.last_day;
        person.replaceChildren(new Option('All employees',''),...data.people.map(p=>new Option(p.name,p.id)));
        site.replaceChildren(new Option('All projects and statuses',''),...data.sites.map(p=>new Option(p.name,p.id)));
        anchor.min=data.first_day;anchor.max=data.last_day;anchor.value=clamp(today);selected=anchor.value;
      }catch{if(tick===version)info.textContent='Could not load the imported schedule.';}
      finally{initialising=false;}
      if(summary)await load();
    };
  }

  async function showOwner(isOwner){
    $('title').textContent='Staff Schedule';
    const tick=version, today=mpToday();
    $('from').value=today;$('to').value=mpPlus(today,6);
    const setup=actual(await client.rpc('get_staff_schedule_setup'));
    const {people,projects,editors}=setup;
    if(tick!==version)return;
    const peopleById=new Map(people.map(p=>[p.id,p]));
    const projectById=new Map(projects.map(p=>[String(p.id),p]));
    $('project').replaceChildren(new Option('Select a site',''),new Option('Remove published assignment','cancel'),...projects.map(p=>new Option([p.codigo,p.nombre].filter(Boolean).join(' · '),String(p.id))));
    $('people').replaceChildren(...people.map(p=>{
      const label=node('label'),check=node('input');check.type='checkbox';check.value=p.id;
      label.append(check,node('span',p.full_name||'Unnamed employee'));return label;
    }));
    $('owner').hidden=false;
    $('employee-access').hidden=!isOwner;
    $('editor-access').hidden=!isOwner;
    if(isOwner){
      setupImported(tick,today);
      const selected=$('editor-person'), enabled=$('editor-enabled'), editorsSet=new Set(editors);
      selected.replaceChildren(new Option('Select an account',''),...people.filter(p=>!p.is_owner&&['admin','supervisor'].includes(p.role)).map(p=>new Option(p.full_name||'Unnamed account',p.id)));
      selected.onchange=()=>{enabled.checked=editorsSet.has(selected.value);};
      $('editor-form').onsubmit=async e=>{
        e.preventDefault();
        const id=selected.value, value=enabled.checked, button=e.currentTarget.querySelector('button');
        if(!id)return;
        button.disabled=true;
        try{
          actual(await client.rpc('set_staff_schedule_editor',{p_user_id:id,p_enabled:value}));
          if(tick!==version)return;
          if(value)editorsSet.add(id);else editorsSet.delete(id);
          alertText('Scheduling permission saved.');
        }catch{alertText('Could not save scheduling permission.');}
        finally{button.disabled=false;}
      };
    }
    const accessPerson=$('access-person');
    const accessMode=$('access-mode');
    if(isOwner) try {
      const currentModes=actual(await client.rpc('get_workforce_access_for_owner'))||[];
      const modes=new Map(currentModes.map(row=>[row.worker_id,row.access_mode]));
      accessPerson.replaceChildren(new Option('Select an employee',''), ...people.filter(p=>['worker','encargado'].includes(p.role)).map(p=>new Option(p.full_name||'Unnamed employee',p.id)));
      accessPerson.onchange=()=>{accessMode.value=modes.get(accessPerson.value)||'';};
      $('access-form').onsubmit=async e=>{
        e.preventDefault();
        const person=accessPerson.value, mode=accessMode.value;
        if(!person||!['schedule','materials'].includes(mode))return;
        const button=e.currentTarget.querySelector('button');button.disabled=true;
        try{
          const newMode=actual(await client.rpc('set_workforce_access',{p_worker_id:person,p_materials:mode==='materials'}));
          if(tick!==version)return;
          modes.set(person,newMode);alertText('Access saved for '+(peopleById.get(person)?.full_name||'the employee')+'.');
        }catch{alertText('Could not save access.');}
        finally{button.disabled=false;}
      };
    } catch { $('access-form').hidden=true; }
    let review=null, reviewVersion=0, busy=false;
    const selectedRange=()=>[$('from').value,$('to').value];
    const changed=()=>{review=null;reviewVersion++;$('publish').disabled=true;$('rows').replaceChildren();$('review').textContent='Review this date range to see the latest changes.';};
    $('from').onchange=changed;$('to').onchange=changed;
    async function refresh(){
      const [from,to]=selectedRange();mpDays(from,to);
      const n=++reviewVersion;
      $('publish').disabled=true; review=null;
      const period=(name,columns)=>()=>client.from(name).select(columns).gte('work_day',from).lte('work_day',to).order('work_day').order('worker_id');
      const [drafts,live]=await Promise.all([
        allPages(period('manpower_draft','worker_id,work_day,project_id')),
        allPages(()=>client.rpc('get_staff_published_schedule',{p_from:from,p_to:to}))
      ]);
      if(tick!==version||n!==reviewVersion)return;
      const draftByKey=new Map(drafts.map(r=>[key(r),r])), liveByKey=new Map(live.map(r=>[key(r),r]));
      const keys=[...new Set([...draftByKey.keys(),...liveByKey.keys()])].sort((a,b)=>a.split('|')[1].localeCompare(b.split('|')[1])||(peopleById.get(a.split('|')[0])?.full_name||'').localeCompare(peopleById.get(b.split('|')[0])?.full_name||''));
      $('rows').replaceChildren(...keys.map(k=>{
        const d=draftByKey.get(k), l=liveByKey.get(k), r=d||l, p=d&&projectById.get(String(d.project_id));
        const tr=node('tr');
        tr.append(node('td',mpFormat(r.work_day)),node('td',peopleById.get(r.worker_id)?.full_name||'Inactive account'),
          node('td',l?[l.project_code,l.project_name].filter(Boolean).join(' · '):'—'),
          node('td',!d?'—':p?[p.codigo,p.nombre].filter(Boolean).join(' · '):'Remove assignment'));
        return tr;
      }));
      review={from,to,count:drafts.length};$('review').textContent=drafts.length+' changes waiting to be published.';$('publish').disabled=!drafts.length;
    }
    async function safely(work){
      if(busy||tick!==version)return;
      busy=true;alertText('Working…');
      try{await work();if($('message').textContent==='Working…')alertText();}
      catch(error){alertText(error?.code==='42501'?'Your account does not have permission for this action.':error instanceof Error?error.message:'Could not complete the action. Please try again.');}
      finally{busy=false;}
    }
    $('refresh').onclick=()=>safely(refresh);
    $('form').onsubmit=e=>{
      e.preventDefault();
      return safely(async ()=>{
        const ids=[...$('people').querySelectorAll('input:checked')].map(e=>e.value);
        if(!ids.length)throw new Error('Select at least one employee.');
        const project=$('project').value, [from,to]=selectedRange(), days=mpDays(from,to,$('weekdays').checked);
        if(!days.length)throw new Error('There are no weekdays in the selected range.');
        if(project!=='cancel'&&!projectById.has(project))throw new Error('Select a site.');
        const rows=ids.flatMap(worker_id=>days.map(work_day=>({worker_id,work_day,project_id:project==='cancel'?null:Number(project)})));
        actual(await client.from('manpower_draft').upsert(rows,{onConflict:'worker_id,work_day'}));
        await refresh();alertText('Draft saved. The team cannot see these changes yet.');
      });
    };
    $('publish').onclick=()=>safely(async ()=>{
      const [from,to]=selectedRange();
      if(!review?.count||review.from!==from||review.to!==to)throw new Error('Review the date range before publishing.');
      if(!window.confirm('Publish changes from '+from+' to '+to+'?'))return;
      const count=actual(await client.rpc('publish_manpower_range',{p_from:from,p_to:to}));
      await refresh();alertText(count+' changes published.');
    });
    try{await refresh();alertText()}catch{alertText('Scheduling is not enabled in this environment yet.');}
  }

  try{
    const response=await client.auth.getUser();
    signedId=response.data?.user?.id||null;
    if(!signedId){alertText('Sign in to SiteOrders and reopen this window.');return;}
    const tick=version, profile=await activeProfile(signedId);
    if(tick!==version)return;
    if(profile?.status!=='activo'){alertText('Your account must be active to view the schedule.');return;}
    document.documentElement.dataset.soTheme=mpTheme(profile.document_theme);
    if(typeof window!=='undefined'){
      const id=signedId;
      const syncTheme=async ()=>{
        if(tick!==version)return;
        try{
          const latest=await activeProfile(id);
          if(tick===version&&latest?.status==='activo')document.documentElement.dataset.soTheme=mpTheme(latest.document_theme);
        }catch{}
      };
      window.addEventListener('focus',syncTheme);
      window.addEventListener('storage',e=>{if(e.key==='siteorders:theme-refresh:'+id)void syncTheme();});
    }
    if(!owner(profile)){
      const mode=typeof client.rpc==='function'?await client.rpc('get_my_workforce_access'):{data:null};
      if(tick!==version)return;
      if(mode.data==='schedule')$('orders-link').hidden=true;
    }
    if(!['admin','supervisor'].includes(profile.role)){await showWorker();return;}
    const staffRole=actual(await client.rpc('get_staff_schedule_role'));
    if(tick!==version)return;
    if(staffRole==='owner'||staffRole==='editor')await showOwner(staffRole==='owner');
    else if(staffRole==='viewer')await showViewer();
    else await showWorker();
  }catch{alertText('Could not load the schedule. Go back to SiteOrders and check your session.');}
}

if(typeof window!=='undefined') {
  if(window.supabase) startManpower(window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY));
  else document.getElementById('mp-message').textContent='Could not connect. Check your connection and reload.';
}
if(typeof module!=='undefined')module.exports={mpDate,mpPlus,mpDays,mpToday,mpMaps,mpPeriod,mpPeriodMove,mpRosterRows,startManpower,mpTheme,mpThemeChoices};
