'use strict';

// MODALS
function openModal(id){document.getElementById(id).classList.add('open');}
function closeModal(id){document.getElementById(id).classList.remove('open');}

const SO_SIDEBAR_STORAGE='siteorders:sidebarCollapsed';
const soSidebarMedia=window.matchMedia('(max-width: 768px)');
let soDesktopSidebarCollapsed=false;
try{soDesktopSidebarCollapsed=localStorage.getItem(SO_SIDEBAR_STORAGE)==='1';}catch(e){}
function syncSidebarState(){
  const sidebar=document.getElementById('app-sidebar'),overlay=document.getElementById('sidebar-overlay'),button=document.getElementById('hamburger-btn');
  if(!sidebar||!overlay||!button)return;
  const mobile=soSidebarMedia.matches;
  if(!mobile)sidebar.classList.remove('open');
  const visible=mobile?sidebar.classList.contains('open'):!soDesktopSidebarCollapsed;
  document.documentElement.classList.toggle('so-sidebar-collapsed',soDesktopSidebarCollapsed);
  overlay.style.display=mobile&&visible?'block':'none';
  sidebar.inert=!visible;
  sidebar.setAttribute('aria-hidden',String(!visible));
  button.setAttribute('aria-expanded',String(visible));
  button.title=visible?'Hide sidebar':'Show sidebar';button.setAttribute('aria-label',button.title);
}
function toggleSidebar(){
  if(soSidebarMedia.matches)document.getElementById('app-sidebar').classList.toggle('open');
  else{
    soDesktopSidebarCollapsed=!soDesktopSidebarCollapsed;
    try{localStorage.setItem(SO_SIDEBAR_STORAGE,soDesktopSidebarCollapsed?'1':'0');}catch(e){}
  }
  syncSidebarState();
}
function closeSidebar(){
  document.getElementById('app-sidebar').classList.remove('open');
  syncSidebarState();
}
if(soSidebarMedia.addEventListener)soSidebarMedia.addEventListener('change',closeSidebar);
else if(soSidebarMedia.addListener)soSidebarMedia.addListener(closeSidebar);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&soSidebarMedia.matches&&document.getElementById('app-sidebar').classList.contains('open')){closeSidebar();document.getElementById('hamburger-btn').focus();}});
syncSidebarState();
const soSidebarButton=document.getElementById('hamburger-btn');
if(soSidebarButton&&typeof window.requestAnimationFrame==='function')window.requestAnimationFrame(()=>window.requestAnimationFrame(()=>soSidebarButton.classList.add('so-sidebar-motion')));
document.addEventListener('click',e=>{if(e.target.classList.contains('modal-overlay'))e.target.classList.remove('open');});
