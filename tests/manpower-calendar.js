'use strict';
const fs=require('node:fs');const assert=require('node:assert/strict');const {parseHTML}=require('linkedom');
const {startManpower,mpPeriod,mpPeriodMove,mpRosterRows}=require('../js/manpower');
assert.deepEqual(mpPeriod('2026-12-18','week').days,['2026-12-14','2026-12-15','2026-12-16','2026-12-17','2026-12-18']);
assert.equal(mpPeriod('2026-12-20','week',true).to,'2026-12-20');
assert.equal(mpPeriod('2028-02-19','month').days.length,29);
assert.equal(mpPeriodMove('2026-12-31','month',1),'2027-01-01');
const fixture=[
{work_day:'2026-12-18',employee:'First employee',person_key:'p1',site_key:'s1',site_name:'First project',site_kind:'project'},
{work_day:'2026-12-18',employee:'Second employee',person_key:'p2',site_key:'s2',site_name:'Second project',site_kind:'project'},
{work_day:'2026-12-19',employee:'Second employee',person_key:'p2',site_key:'s1',site_name:'First project',site_kind:'project'}
];
assert.deepEqual(mpRosterRows(fixture,'p2','s1'),[fixture[2]]);
function mock(role){
  let onAuth;const calls=[];const ok=data=>({data,error:null});
  const chain=(data)=>{const a={then:(fn,err)=>Promise.resolve(ok(data)).then(fn,err)};for(const k of ['select','gte','lte','order','range','eq','maybeSingle'])a[k]=()=>a;return a;};
  return {calls,signOut:()=>onAuth('SIGNED_OUT'),auth:{getUser:async()=>({data:{user:{id:'fixture'}}}),onAuthStateChange:fn=>{onAuth=fn;}},from(name){return chain(name==='profiles'?{role:role==='owner'?'admin':'supervisor',status:'activo',is_owner:role==='owner'}:[]);},rpc(name,args){calls.push([name,args]);if(name==='get_staff_schedule_role')return chain(role);
    if(name==='get_staff_schedule_setup')return chain({people:[],projects:[],editors:[]});
    if(name==='get_imported_manpower_summary')return chain({people:[{id:'p1',name:'First employee'},{id:'p2',name:'Second employee'}],sites:[{id:'s1',name:'First project'},{id:'s2',name:'Second project'}],first_day:'2026-12-01',last_day:'2027-01-31',entries:3});
    if(name==='get_imported_manpower_range')return chain(fixture.filter(r=>r.work_day>=args.p_from&&r.work_day<=args.p_to));
    if(name==='get_imported_staff_contact')return chain('0000 0000');
    return chain([]);
  }};
}
function init(){
  const {document}=parseHTML(fs.readFileSync('manpower.html','utf8'));
  global.document=document;
  global.Option=function(name,value){const o=document.createElement('option');o.textContent=name;o.setAttribute('value',value);return o;};
  for(const s of document.querySelectorAll('select')){let val='';Object.defineProperty(s,'value',{get:()=>val,set:v=>{val=v;}});}
  return id=>document.getElementById('mp-'+id);
}
(async()=>{
  let $=init();
  const c=mock('owner');
  await startManpower(c);
  assert.equal($('imported').hidden,false);
  $('imported').open=true;await $('imported').ontoggle();
  $('import-anchor').value='2026-12-18';await $('import-anchor').onchange();
  assert.equal($('import-calendar').querySelectorAll('button').length,5);
  assert.match($('import-rows').textContent,/First employee/);
  assert.match($('import-rows').textContent,/Second project/);
  $('import-site').value='s1';$('import-site').onchange();
  assert.doesNotMatch($('import-rows').textContent,/Second employee/);
  $('import-person').value='p2';await $('import-person').onchange();
  assert.match($('import-phone').textContent,/0000 0000/);
  assert.doesNotMatch($('import-rows').textContent,/First employee/);
  await $('import-month').onclick();
  assert.equal($('import-calendar').querySelectorAll('button').length,31);
  const saturday=[...$('import-calendar').querySelectorAll('button')].find(x=>x.getAttribute('aria-label').includes('Saturday 19 Dec'));
  assert.ok(saturday);saturday.onclick();
  assert.match($('import-rows').textContent,/Second employee/);
  assert.match($('import-rows').textContent,/First project/);
  await $('import-next').onclick();assert.doesNotMatch($('import-rows').textContent,/Second employee/);
  await $('import-clear').onclick();assert.equal($('import-site').value,'');
  c.signOut();assert.equal($('import-rows').textContent,'');assert.equal($('import-phone').textContent,'');
  $=init();const viewer=mock('viewer');await startManpower(viewer);assert.equal($('imported').hidden,true);
  assert.equal(viewer.calls.some(([name])=>name.startsWith('get_imported_')),false);
  console.log('Weekly and monthly calendar, day details, combined filters, phone, and access separation passed.');
})().catch(err=>{console.error(err);process.exitCode=1;});
