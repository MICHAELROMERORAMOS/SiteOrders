'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const run=(file,c)=>vm.runInContext(fs.readFileSync(file,'utf8'),c);
const css=fs.readFileSync('css/styles.css','utf8');
assert.match(css,/:is\(th,td\) \{ border:1px solid var\(--border2\); \}/);
assert.match(css,/\.selected-order-thumb\s*\{\s*width: 44px;\s*height: 44px/);
const nodes=Object.fromEntries(['order-detail-body','order-detail-footer','selected-order-items','returns-list'].map(id=>[id,{}]));
const item={id:9,material_id:7,material_code_snapshot:'RG-1',material_name_snapshot:'Grille',unit_snapshot:'pcs',cantidad:20,quantity_delivered:12,quantity_received:12};
const records={
 pedido_items:[item],order_dispatches:[],order_alternatives:[],
 order_activity:[{details:{message:'Received materials',actor_name:'Warehouse'}}],
 material_returns:[{id:'sample1',project_id:1,project_sequence:12,order_number:'RET-12',status:'submitted',return_date:'2026-12-17'}]
};
const ctx=vm.createContext({
 window:{siteOrdersLegacy:{}},document:{getElementById:id=>nodes[id],addEventListener(){}},
 allMaterials:[{id:7,nombre:'Grille',id_material:'RG-1',unidad_medida:'pcs',imagen_url:'grille.png'}],
 orderItems:[item],allProjects:[{id:1,codigo:'C26',nombre:'BELS'}],
 canProposeAlternative:()=>false,canDecideAlternative:()=>false,canApproveOrder:()=>false,canEditWorkflowOrder:()=>false,canDispatchOrder:()=>false,canConfirmReceipt:()=>false,
 escapeOrderText:String,_pdfOrder:null,_pdfItems:null,openModal(){},
 sb:{from(table){const result={data:records[table]};return {select(){return this},eq(){return this},order(){return this},limit(){return this},then(resolve){return resolve(result)}}}}
});
for(const f of ['js/orders.js','js/material-returns.js','js/workflow-v2.js'])run(f,ctx);
(async()=>{
 await ctx.viewOrder({id:42,status:'partial'});
 const request=nodes['order-detail-body'].innerHTML;
 assert.match(request,/<table class="so-order-lines"/);
 assert.match(request,/<td>RG-1<\/td>[\s\S]*?>20<\/td><td[^>]*>12<\/td><td[^>]*>12<\/td><td[^>]*>8<\/td>/);
 assert.match(request,/aria-label="Request activity"/);
 await ctx.refreshMaterialReturnsList();
 const returns=nodes['returns-list'].innerHTML;
 assert.match(returns,/<table aria-label="Material Returns"/);
 assert.match(returns,/RET-12[\s\S]*Sent for review[\s\S]*openMaterialReturn\('sample1'\)/);
 ctx.renderSelectedOrderItems();
 const selected=nodes['selected-order-items'].innerHTML;
 assert.match(selected,/<table aria-label="Selected materials"/);
 assert.match(selected,/<div class="selected-order-thumb"><img src="grille.png" alt="Grille"><\/div>/);
 assert.match(selected,/openOrderItemModal\(7\)/);
 console.log('Request totals, activity, return groups, selected material fields and photo markup passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
