'use strict';
// Run with LINKEDOM_PATH pointing to linkedom. Uses synthetic data only.
const {parseHTML}=require(process.env.LINKEDOM_PATH||'linkedom');
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const html=fs.readFileSync('manpower.html','utf8'),js=fs.readFileSync('js/manpower.js','utf8');
class FixedDate extends Date { constructor(...args){super(...(args.length?args:['2027-01-03T23:15:00Z']))} }
async function open(user){
 const {document}=parseHTML(html);
 const calls=[];
 const rows=[{worker_id:'worker-a',work_day:'2027-01-05',project_code:'TEST-A',project_name:'Synthetic Alpha',site_address:'4 Test Street'},
   {worker_id:'worker-b',work_day:'2027-01-06',project_code:'TEST-B',project_name:'Synthetic Beta',site_address:'5 Test Street'}];
 const client={auth:{getUser:async()=>({data:{user}}),onAuthStateChange(fn){this.changed=fn}},from(table){
   calls.push(table);let items=table==='profiles'?[{id:'worker-a',status:'activo',role:'encargado',is_owner:false}]:rows.slice();
   return {select(){return this},eq(k,v){items=items.filter(x=>x[k]===v);return this},gte(k,v){items=items.filter(x=>x[k]>=v);return this},lte(k,v){items=items.filter(x=>x[k]<=v);return this},order(){return this},limit(n){items=items.slice(0,n);return this},async maybeSingle(){return {data:items[0]||null}},then(resolve){return resolve({data:items})}};
 }};
 const ctx={document,client,URL,Date:FixedDate,console,Intl};
 vm.createContext(ctx);vm.runInContext(js,ctx);await vm.runInContext('startManpower(client)',ctx);
 return {document,client,calls};
}
(async()=>{
 const signedOut=await open(null);
 assert.deepEqual(signedOut.calls,[]);
 assert.match(signedOut.document.getElementById('mp-message').textContent,/Sign in to SiteOrders/);
 const {document,client,calls}=await open({id:'worker-a'});
 assert.equal(document.getElementById('mp-owner').hidden,true);
 const days=document.getElementById('mp-days');
 assert.match(days.textContent,/To be confirmed/);
 assert.match(days.textContent,/Synthetic Alpha/);
 assert.doesNotMatch(days.textContent,/Synthetic Beta/);
 assert.equal(days.querySelectorAll('article').length,2);
 assert.equal(new URL(days.querySelector('a').href).searchParams.get('query'),'4 Test Street');
 assert.ok(!calls.includes('manpower_draft'));
 client.auth.changed('SIGNED_OUT',null);
 assert.equal(days.childElementCount,0);
 assert.equal(document.getElementById('mp-worker').hidden,true);
 console.log('Manpower window: sign-in gate, private schedule, no draft query, map and logout passed.');
})().catch(err=>{console.error(err);process.exitCode=1;});
