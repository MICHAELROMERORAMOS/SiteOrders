'use strict';
const fs=require('node:fs');const assert=require('node:assert/strict');
const {mpTheme,mpThemeChoices}=require('../js/manpower');
const {PGlite}=require('@electric-sql/pglite');
const css=fs.readFileSync('css/manpower.css','utf8');
const profile=fs.readFileSync('js/project-documents.js','utf8');
const main=fs.readFileSync('css/styles.css','utf8');
const html=fs.readFileSync('manpower.html','utf8');
assert.equal(new Set(mpThemeChoices).size,10);
assert.equal(mpTheme('unknown'),'orange');
assert.equal(mpTheme(null),'orange');
assert.doesNotMatch(html,/<select[^>]+(?:theme|appearance)/i);
const lum=c=>{
 const vals=c.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
 return .2126*vals[0]+.7152*vals[1]+.0722*vals[2];
};
const contrast=(a,b)=>{let x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
for(const name of mpThemeChoices){
 assert.equal(mpTheme(name),name);
 assert.ok(profile.includes(name+":'"));
 if(name!=='orange')assert.ok(main.includes('data-so-theme="'+name+'"'));
 const match=css.split('\n').find(l=>l.startsWith(':root[data-so-theme="'+name+'"]'));
 assert.ok(match);
 const c=Object.fromEntries([...match.matchAll(/--mp-([a-z-]+):(#(?:[a-f0-9]{6}|[a-f0-9]{3}))/gi)].map(m=>[m[1],m[2].length===4?'#'+m[2].slice(1).split('').map(v=>v+v).join(''):m[2]]));
 for(const [a,b] of [['text','bg'],['text','surface'],['text','tint'],['text','selected'],['muted','bg'],['muted','surface'],['on-accent','accent']])assert.ok(contrast(c[a],c[b])>=4.5,[name,a,b].join(' '));
}
(async()=>{
 const db=new PGlite();
 const user='00000000-0000-0000-0000-000000000001';
 try{
 await db.exec(`
 create schema auth;create schema material_request_private;
 create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('app.fixture_actor',true),'')::uuid $$;
 create function public.is_active_user() returns boolean language sql stable as $$ select auth.uid() is not null $$;
 create table public.profiles (id uuid primary key,document_initials text,document_theme text constraint profiles_document_theme_check check(document_theme in ('orange','ocean','forest','violet','slate','midnight','charcoal')));
 create table material_request_private.document_initials_history(initials text primary key,user_id uuid);
 insert into public.profiles values ('${user}','TEST','orange');
 `);
 await db.exec(fs.readFileSync('database/schedule-profile-themes.sql','utf8'));
 await assert.rejects(()=>db.query("select public.save_my_document_profile(null,'teal')"),e=>e.code==='42501');
 await db.exec("set app.fixture_actor='"+user+"'");
 for(const theme of mpThemeChoices){
  const r=await db.query("select public.save_my_document_profile(null,$1) as saved",[theme]);
  assert.equal(r.rows[0].saved.document_theme,theme);
  assert.equal(r.rows[0].saved.document_initials,'TEST');
 }
 await assert.rejects(()=>db.query("select public.save_my_document_profile(null,'invalid')"),e=>e.code==='22023');
 console.log('Ten saved profile themes, Schedule contrast, settings placement and validation passed.');
 }finally{await db.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
