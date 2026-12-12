'use strict';

// PROJECTS
// Display only: preserve the stored project code and name.
function formatProjectLabel(code,name){return [String(code??'').trim(),String(name??'').trim()].filter(Boolean).join(' - ');}
async function loadProjects(){
  const{data}=await sb.from('proyectos').select('*').order('nombre');
  allProjects=data||[];
  populateProjectSelects();

  // If the app opens directly on New Order, projects may arrive after the page renders.
  // Reload the saved draft once the project options are available.
  if(currentPage==='nuevo-pedido'){
    loadOrderDraft();
    renderSelectedOrderItems();
  }
}

function populateProjectSelects(){
  const el=document.getElementById('order-project');
  if(el){
    const v=el.dataset.pendingValue || el.value;
    while(el.options.length>1)el.remove(1);
    allProjects.filter(p=>p.estado==='activo').forEach(p=>el.add(new Option(formatProjectLabel(p.codigo,p.nombre),p.id)));
    el.value=v;
    delete el.dataset.pendingValue;
  }
  const all=document.getElementById('filter-all-project');
  if(all){while(all.options.length>1)all.remove(1);allProjects.forEach(p=>all.add(new Option(formatProjectLabel(p.codigo,p.nombre),p.id)));}
}

async function loadMaterials(){
  // PostgREST defaults to a 1,000-row cap. Retrieve the catalogue in bounded pages.
  const materials=[];const page=500;
  for(let offset=0;;offset+=page){const {data,error}=await sb.from('materiales').select('*, categorias(nombre, icono)').order('nombre').order('id').range(offset,offset+page-1);if(error)throw error;materials.push(...(data||[]));if(!data||data.length<page)break;}
  allMaterials=materials;
  renderCatalog();
  renderAdminMaterials();
  renderNewOrderMaterials();
  renderSelectedOrderItems();
}
