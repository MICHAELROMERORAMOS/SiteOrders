'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const ExcelJS=require(process.env.EXCELJS_PATH);const ctx={Date,ExcelJS,console};vm.createContext(ctx);
vm.runInContext(fs.readFileSync('js/documents.js','utf8'),ctx);
vm.runInContext(fs.readFileSync('js/document-excel-import.js','utf8'),ctx);
(async()=>{
 const source=fs.readFileSync('assets/templates/material-request-template.xlsx');
 for(const [type,name,qty] of [['request','MATERIAL REQUEST','QTY Ordered'],['allocation','MATERIAL ALLOCATION','QTY Allocated'],['return','MATERIAL RETURN','QTY Returned']]){
  const w=new ExcelJS.Workbook();await w.xlsx.load(source);const s=w.getWorksheet('MATERIAL REQUEST');assert.ok(s);s.name=name;s.getCell('G5').value=qty;assert.equal(s.getCell('F5').value,'Supplier');
  ctx.addDocumentImportSkuColumn(s);s.spliceRows(27,0,...Array.from({length:279},()=>[]));for(let i=0;i<279;i++)ctx.copyExcelRowStyle(s,26,27+i);
  for(let row=6;row<=305;row++){for(const col of ['C','D','E','F','G','H','I','J','K'])s.getCell(col+row).value=null;s.getCell('C'+row).value=row-5;}
  const catalogue=Array.from({length:170},(_,i)=>({id:i+1,id_material:'SKU-'+i,nombre:'Material '+i,unidad_medida:'pcs'}));
  for(let i=0;i<170;i++){const r=i+6;s.getCell('K'+r).value=catalogue[i].id_material;s.getCell('D'+r).value=catalogue[i].nombre;s.getCell('G'+r).value=i+1;s.getCell('H'+r).value='pcs';}
  ctx.extendDocumentPrintArea(s,310);
  const bytes=await w.xlsx.writeBuffer();const out=new ExcelJS.Workbook();await out.xlsx.load(bytes);
  const sheet=ctx.documentImportWorkbookSheet(out,type),p=ctx.parseDocumentExcel(sheet,type,catalogue);
  assert.equal(p.lines.length,170,JSON.stringify(p.errors.slice(0,3)));assert.equal(p.errors.length,0,JSON.stringify(p.errors.slice(0,5)));assert.equal(p.lines[169].quantity,170);
  assert.ok(!String(sheet.pageSetup.printArea).includes(':K'),'SKU should be outside corporate print area');
  console.log(type+' actual XLSX round trip passed: '+p.lines.length+' lines; print '+sheet.pageSetup.printArea);
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
