'use strict';
// Use the document root so every page, sidebar and modal remains accessible.
function siteFullscreenActive(){return Boolean(document.fullscreenElement||document.webkitFullscreenElement);}
function siteFullscreenSupported(){
 const root=document.documentElement;
 return (typeof root.requestFullscreen==='function'&&document.fullscreenEnabled!==false&&typeof document.exitFullscreen==='function')||
 (typeof root.webkitRequestFullscreen==='function'&&document.webkitFullscreenEnabled!==false&&typeof document.webkitExitFullscreen==='function');
}
function syncSiteFullscreen(){
 const button=document.getElementById('so-fullscreen-toggle');if(!button)return;
 const active=siteFullscreenActive();
 button.hidden=!active&&!siteFullscreenSupported();
 button.setAttribute('aria-pressed',String(active));
 const title=active?'Exit full screen':'Enter full screen';
 button.title=title;button.setAttribute('aria-label',title);
 document.getElementById('so-fullscreen-label').textContent=active?'Normal Screen':'Full Screen';
 document.getElementById('so-fullscreen-enter').hidden=active;
 document.getElementById('so-fullscreen-exit').hidden=!active;
}
let siteFullscreenBusy=false;
async function toggleSiteFullscreen(){
 if(siteFullscreenBusy)return;
 const root=document.documentElement;
 siteFullscreenBusy=true;
 try{
  if(siteFullscreenActive()){
   const exit=document.exitFullscreen||document.webkitExitFullscreen;
   if(exit)await exit.call(document);
  }else if(siteFullscreenSupported()){
   const enter=root.requestFullscreen||root.webkitRequestFullscreen;
   await enter.call(root);
  }
 }catch(error){alert('Full screen is unavailable in this browser or window.');}
 finally{siteFullscreenBusy=false;syncSiteFullscreen();}
}
document.addEventListener('fullscreenchange',syncSiteFullscreen);
document.addEventListener('webkitfullscreenchange',syncSiteFullscreen);
syncSiteFullscreen();
