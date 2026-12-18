'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const { PGlite }=require('@electric-sql/pglite');
const users={owner:'00000000-0000-0000-0000-000000000001',admin:'00000000-0000-0000-0000-000000000002',supervisor:'00000000-0000-0000-0000-000000000003',worker:'00000000-0000-0000-0000-000000000004'};
(async()=>{
  const db=new PGlite();
  const day='2026-12-21',day2='2026-12-22';
  const dateArgs="'"+day+"','"+day2+"'";
  try{
    await db.exec(`
      create role anon; create role authenticated; create schema auth;
      grant usage on schema auth to authenticated,anon;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      create table public.profiles(id uuid primary key,full_name text,role text,status text,is_owner boolean,document_authorized boolean);
      create table public.proyectos(id integer primary key,codigo text,nombre text,direccion text);
      create table public.project_members(project_id integer,user_id uuid);
      grant select on public.profiles,public.proyectos to authenticated;
      create schema siteorders_manpower_private;
      create function public.get_my_workforce_access() returns text language sql stable as $$ select null::text $$;
      insert into public.profiles values
        ('${users.owner}','Owner','admin','activo',true,true),
        ('${users.admin}','Admin','admin','activo',false,true),
        ('${users.supervisor}','Supervisor','supervisor','activo',false,true),
        ('${users.worker}','Worker','encargado','activo',false,false);
      insert into public.proyectos values (1,'A','Site A','Address A'),(2,'B','Site B','Address B');
      insert into public.project_members values (1,'${users.supervisor}');
    `);
    for(const f of ['manpower-planner.sql','manpower-delegation.sql'])await db.exec(fs.readFileSync('database/'+f,'utf8'));
    async function as(id){await db.exec("reset role; set request.jwt.claim.sub='"+id+"'; set role authenticated;");}
    const q=async(sql)=>(await db.query(sql)).rows;
    const role=async()=>(await q('select public.get_staff_schedule_role() as role'))[0].role;
    const draft=(d,p)=>q("insert into public.manpower_draft(worker_id,work_day,project_id) values ('"+users.worker+"','"+d+"',"+p+") on conflict(worker_id,work_day) do update set project_id=excluded.project_id");
    const published=()=>q('select * from public.get_staff_published_schedule('+dateArgs+')');
    const publish=()=>q('select public.publish_manpower_range('+dateArgs+') as n');
    const grant=(id,value)=>q("select public.set_staff_schedule_editor('"+id+"',"+value+")");
    const denied=(fn)=>assert.rejects(fn,e=>e.code==='42501');
    await as(users.owner);
    assert.equal(await role(),'owner');
    await draft(day,1);await draft(day2,2);
    assert.equal((await publish())[0].n,2);
    await as(users.supervisor);
    assert.equal(await role(),'viewer');
    assert.deepEqual((await published()).map(x=>x.project_code),['A']);
    await denied(()=>draft(day,2));await denied(publish);await denied(()=>grant(users.supervisor,true));
    await as(users.admin);
    assert.equal(await role(),'viewer');assert.deepEqual(await published(),[]);
    await denied(()=>q('select public.get_staff_schedule_setup()'));
    await as(users.worker);
    await denied(published);
    assert.deepEqual((await q('select project_code from public.manpower_published order by work_day')).map(x=>x.project_code),['A','B']);
    await as(users.owner);await grant(users.supervisor,true);
    await as(users.supervisor);
    assert.equal(await role(),'editor');
    assert.equal((await published()).length,2);
    assert.equal((await q('select public.get_staff_schedule_setup() as data'))[0].data.people.length,4);
    await denied(()=>q("insert into public.manpower_published(worker_id,work_day,project_name) values ('"+users.worker+"','2026-12-23','Not allowed')"));
    await draft(day,2);await draft(day2,null);
    assert.equal((await published()).length,2);
    assert.equal((await publish())[0].n,2);
    assert.deepEqual((await published()).map(x=>x.project_code),['B']);
    await as(users.owner);await grant(users.supervisor,false);
    await as(users.supervisor);assert.equal(await role(),'viewer');assert.deepEqual(await published(),[]);await denied(publish);
    console.log('Owner-only delegation, project-scoped viewing, employee privacy, draft, publish, reassignment, removal and revocation passed.');
  }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
