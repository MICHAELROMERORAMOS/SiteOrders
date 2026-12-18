'use strict';
let quickMaterialContext=null,quickMaterialExisting=null;
function normalizeQuickSku(value){return String(value??'').trim().toUpperCase();}
function findQuickMaterial(sku){const normalized=normalizeQuickSku(sku);return normalized?allMaterials.find(m=>normalizeQuickSku(m.id_material)===normalized):undefined;}
function openQuickMaterial(type){
 if(currentProfile?.workforceAccess==='materials')return alert('Choose a material from the existing catalogue.');
 if(!canCreateOrder()||!['request','return','allocation'].includes(type))return;
 if(type==='return'&&(!mrIsDraft()||!mrCanEdit()))return;
 if(type==='allocation'&&!soAllocationAllowed(soAllocation.record))return;
 const field={request:'order-project',return:'return-project',allocation:'so-allocation-project'}[type];
 const project=Number(document.getElementById(field)?.value);
 if(!project||!workflowProjectAllowed(project)){alert('Select an assigned project first.');return;}
 quickMaterialContext={type,project};quickMaterialExisting=null;
 const search={request:'order-filter-search',return:'return-material-search',allocation:'so-allocation-search'}[type];
 document.getElementById('so-qm-sku').value='';
 document.getElementById('so-qm-name').value=document.getElementById(search)?.value.trim()||'';
 document.getElementById('so-qm-desc').value='';document.getElementById('so-qm-unit').value='pcs';
 const category=document.getElementById('so-qm-category');
 category.innerHTML='<option value="">Select category</option>'+allCategories.map(c=>'<option value="'+Number(c.id)+'">'+wfEscape(c.nombre)+'</option>').join('');
 const materials=allCategories.find(c=>c.nombre==='Materials');if(materials)category.value=String(materials.id);
 document.getElementById('so-qm-status').textContent='';
 document.getElementById('so-quick-material-modal').classList.add('open');checkQuickMaterialSku();
 document.getElementById('so-qm-sku').focus();
}
function closeQuickMaterial(){if(document.getElementById('so-qm-save').dataset.busy==='1')return;document.getElementById('so-quick-material-modal').classList.remove('open');quickMaterialContext=null;}
function checkQuickMaterialSku(){
 quickMaterialExisting=findQuickMaterial(document.getElementById('so-qm-sku').value)||null;
 document.getElementById('so-qm-duplicate').textContent=quickMaterialExisting?'Existing SKU: '+quickMaterialExisting.nombre:'';
 document.getElementById('so-qm-existing').hidden=!quickMaterialExisting;
 const save=document.getElementById('so-qm-save');save.disabled=save.dataset.busy==='1'||Boolean(quickMaterialExisting);
}
function attachQuickMaterial(m){
 const context=quickMaterialContext;if(!context)return;
 if(!allMaterials.some(x=>Number(x.id)===Number(m.id)))allMaterials.push(m);
 allMaterials.sort((a,b)=>String(a.nombre).localeCompare(String(b.nombre)));
 closeQuickMaterial();
 if(context.type==='request'){renderNewOrderMaterials();openOrderItemModal(m.id);}
 else if(context.type==='return'){renderReturnMaterialMatches();openReturnMaterialQuantity(m.id);}
 else if(context.type==='allocation'){
  if(soAllocation.items.length>=300&&!soAllocation.items.some(i=>Number(i.material_id)===Number(m.id))){alert('Maximum 300 material lines. The material is saved in the catalogue.');return;}
  if(!soAllocation.items.some(i=>Number(i.material_id)===Number(m.id))){
   soAllocation.items.push({material_id:m.id,sku_snapshot:m.id_material,description_snapshot:m.nombre,unit_snapshot:m.unidad_medida,quantity:1,observation:''});
  }
  renderAllocationLines();filterAllocationMaterials();
 }
}
function useExistingQuickMaterial(){if(document.getElementById('so-qm-save').dataset.busy==='1')return;if(quickMaterialExisting)attachQuickMaterial(quickMaterialExisting);}
async function saveQuickMaterial(){
 const context=quickMaterialContext,button=document.getElementById('so-qm-save'),status=document.getElementById('so-qm-status');
 if(!context||button.disabled||button.dataset.busy==='1'||!canCreateOrder())return;
 const val=id=>document.getElementById(id).value.trim();
 const sku=normalizeQuickSku(val('so-qm-sku')),name=val('so-qm-name'),unit=val('so-qm-unit'),category=Number(val('so-qm-category'));
 if(!sku||!name||!unit||!category){status.textContent='Complete all required fields.';return;}
 if(findQuickMaterial(sku)){checkQuickMaterialSku();return;}
 button.disabled=true;button.dataset.busy='1';status.textContent='Creating material…';
 try{
  const {data,error}=await sb.rpc('quick_create_document_material',{p_project_id:context.project,p_sku:sku,p_name:name,p_description:val('so-qm-desc')||null,p_category_id:category,p_unit:unit});
  if(error){
   if(error.code==='23505'){
    const existing=await sb.from('materiales').select('*,categorias(nombre,icono)').ilike('id_material',sku.replace(/[%_\\]/g,c=>'\\'+c)).limit(2);
    const match=(existing.data||[]).find(m=>normalizeQuickSku(m.id_material)===sku);
    if(match){if(!allMaterials.some(m=>m.id===match.id))allMaterials.push(match);checkQuickMaterialSku();}
   }
   status.textContent=error.message;return;
  }
  button.dataset.busy='0';attachQuickMaterial(data);
 }catch(e){status.textContent=e.message;}finally{button.dataset.busy='0';checkQuickMaterialSku();}
}
