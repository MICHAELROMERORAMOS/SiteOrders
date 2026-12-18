'use strict';
const fs=require('node:fs');const assert=require('node:assert/strict');const {PGlite}=require('@electric-sql/pglite');
(async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   create role anon;create role authenticated;
   create schema siteorders_manpower_private;
   revoke all on schema siteorders_manpower_private from public,anon,authenticated;
   create function public.get_staff_schedule_role() returns text language sql stable as $$
     select coalesce(nullif(current_setting('app.fixture_role',true),''),'personal')
   $$;
  `);
  for(const path of ['database/manpower-import.sql','database/manpower-contacts.sql'])await db.exec(fs.readFileSync(path,'utf8'));
  await db.exec(`
   insert into siteorders_manpower_private.imported_roster values
     ('p1','Fixture employee A','','',true,''),
     ('p2','Fixture employee B','','',true,'');
   insert into siteorders_manpower_private.imported_contact_numbers values ('p1','0000 0000');
  `);
  const select=id=>db.query('select public.get_imported_staff_contact($1) as value',[id]);
  for(const r of ['viewer','editor','personal']){
    await db.exec("reset role;set app.fixture_role='"+r+"';set role authenticated");
    await assert.rejects(()=>select('p1'),e=>e.code==='42501');
  }
  await db.exec("reset role;set app.fixture_role='owner';set role authenticated");
  assert.equal((await select('p1')).rows[0].value,'0000 0000');
  assert.equal((await select('p2')).rows[0].value,null);
  await assert.rejects(()=>db.query('select * from siteorders_manpower_private.imported_contact_numbers'),e=>e.code==='42501');
  console.log('Only the owner can retrieve the selected employee number.');
 }finally{await db.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
