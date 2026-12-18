'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const { PGlite }=require('@electric-sql/pglite');
(async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   create role anon; create role authenticated;
   create schema siteorders_manpower_private;
   revoke all on schema siteorders_manpower_private from public,anon,authenticated;
   create function public.get_staff_schedule_role() returns text language sql stable as $$
     select coalesce(nullif(current_setting('app.fixture_role',true),''),'personal')
   $$;
  `);
  await db.exec(fs.readFileSync('database/manpower-import.sql','utf8'));
  await db.exec(`
    insert into siteorders_manpower_private.imported_roster values
      ('p1','Synthetic Employee A','Mechanical','1',true,'Operations'),
      ('p2','Synthetic Employee B','Mechanical','2',true,'Operations');
    insert into siteorders_manpower_private.imported_sites values
      ('C00.01','Synthetic site','project',null),('st1','Synthetic status','status',null);
    insert into siteorders_manpower_private.imported_shifts values
      ('p1','2026-01-01','C00.01'),('p1','2026-01-02','st1'),('p2','2026-01-02','C00.01');
    insert into siteorders_manpower_private.imported_holidays values ('2026-01-01','Fixture holiday');
  `);
  async function role(role,dbRole='authenticated'){await db.exec("reset role; set app.fixture_role='"+role+"'; set role "+dbRole);}
  const q=async(s)=>(await db.query(s)).rows;
  const summary=()=>q('select public.get_imported_manpower_summary() as result');
  const range=(extra='')=>q("select * from public.get_imported_manpower_range('2026-01-01','2026-01-07'"+extra+")");
  const deny=(fn)=>assert.rejects(fn,e=>e.code==='42501');
  for(const viewer of ['viewer','editor','personal']){await role(viewer);await deny(summary);await deny(range);}
  await role('personal','anon');await deny(summary);
  await role('owner');
  const data=(await summary())[0].result;
  assert.equal(data.entries,3);assert.equal(data.people.length,2);assert.equal(data.holidays,1);
  assert.deepEqual((await range()).map(x=>x.site_kind),['project','status','project']);
  assert.equal((await range(",'p2'")).length,1);
  assert.equal((await range(",null,'C00.01'")).length,2);
  await deny(()=>q('select * from siteorders_manpower_private.imported_roster'));
  await assert.rejects(()=>q("select * from public.get_imported_manpower_range('2026-01-01','2026-02-15')"),e=>e.code==='22023');
  console.log('Imported schedule owner-only access, filters and record counts passed.');
 }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
