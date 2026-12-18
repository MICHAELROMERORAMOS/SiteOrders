'use strict';
const fs=require('node:fs');const vm=require('node:vm');const assert=require('node:assert/strict');
const html=fs.readFileSync('index.html','utf8'),css=fs.readFileSync('css/styles.css','utf8'),js=fs.readFileSync('js/ui.js','utf8');
assert.match(html,/class="so-sidebar-wheel"/);
assert.match(html,/class="so-sidebar-chevron"/);
assert.match(css,/\[aria-expanded="false"\] \.so-sidebar-wheel\{transform:rotate\(1turn\)/);
assert.match(css,/\[aria-expanded="false"\] \.so-sidebar-chevron\{transform:rotate\(\.5turn\)/);
assert.match(css,/@media\(prefers-reduced-motion:no-preference\)\{\s*\.hamburger-btn\.so-sidebar-motion/);
assert.match(css,/\.so-sidebar-wheel\{transition:transform 1500ms ease-in-out/);
assert.match(css,/\.so-sidebar-chevron\{transition:transform 1500ms ease-in-out/);
function run(mobile,persisted){
 const el=()=>{const attrs=new Map(),classes=new Set();return{attrs,style:{},focused:false,focus(){this.focused=true;},setAttribute(k,v){attrs.set(k,v);},classList:{add:k=>classes.add(k),remove:k=>classes.delete(k),contains:k=>classes.has(k),toggle(k,v){const next=v??!classes.has(k);if(next)classes.add(k);else classes.delete(k);return next;}}}};
 const [aside,overlay,button,root]=[el(),el(),el(),el()],events={},store={'siteorders:sidebarCollapsed':persisted?'1':'0'},nodes={'app-sidebar':aside,'sidebar-overlay':overlay,'hamburger-btn':button};
 const ctx={window:{requestAnimationFrame:fn=>fn(),matchMedia:()=>({matches:mobile,addEventListener(){}})},document:{documentElement:root,getElementById:id=>nodes[id],addEventListener:(name,fn)=>{events[name]=fn;}},localStorage:{getItem:k=>store[k],setItem:(k,v)=>{store[k]=v;}}};
 vm.runInNewContext(js,ctx);
 const check=v=>{assert.equal(button.attrs.get('aria-expanded'),String(v));assert.equal(button.attrs.get('aria-label'),v?'Hide sidebar':'Show sidebar');assert.equal(aside.inert,!v);assert.equal(overlay.style.display,mobile&&v?'block':'none');};
 const first=!mobile&&!persisted;check(first);assert.ok(button.classList.contains('so-sidebar-motion'));
 ctx.toggleSidebar();check(!first);
 if(mobile){events.keydown({key:'Escape'});check(false);assert.equal(button.focused,true);assert.equal(store['siteorders:sidebarCollapsed'],persisted?'1':'0');}
 else{assert.equal(store['siteorders:sidebarCollapsed'],first?'1':'0');ctx.toggleSidebar();check(first);}
}
run(false,false);run(false,true);run(true,false);run(true,true);
console.log('Sidebar wheel and arrow, desktop state, mobile Escape and reduced-motion rule passed.');
