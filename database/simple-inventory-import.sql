begin;
create function material_request_private.inventory_name_key(v text) returns text language sql immutable set search_path='' as $$select lower(regexp_replace(btrim(coalesce(v,'')),'[[:space:]]+',' ','g'))$$;
create function material_request_private.inventory_unit_key(v text) returns text language sql immutable set search_path='' as $$
 select case when regexp_replace(material_request_private.inventory_name_key(v),'[.]$','') in ('no','nos','number','numbers','pc','pcs','piece','pieces','unit','units','each','ea') then 'unit' else material_request_private.inventory_name_key(v) end
$$;
revoke all on function material_request_private.inventory_name_key(text),material_request_private.inventory_unit_key(text) from public,anon,authenticated;
create function public.import_inventory_catalogue(p_file_key text,p_batch integer,p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare x record; m public.materiales%rowtype; cat integer; matches integer; code text; previous text; h text:=md5(p_rows::text); n int:=0; created int:=0; retained int:=0; used integer[]:=array[]::integer[];
begin
 if auth.uid() is null or not public.is_active_admin() then raise exception using errcode='42501',message='Administrator access required';end if;
 if p_file_key is null or p_file_key !~ '^[a-f0-9]{64}$' or p_batch is null or p_batch<0 then raise exception 'Invalid import key';end if;
 if p_rows is null or jsonb_typeof(p_rows)<>'array' then raise exception 'Invalid rows';end if;
 if jsonb_array_length(p_rows) not between 1 and 250 then raise exception '1–250 rows per batch';end if;
 perform pg_advisory_xact_lock(hashtext('siteorders-stock-import'));
 select payload_hash into previous from material_request_private.stock_import_batches where file_key=p_file_key and batch_no=p_batch;
 if found then
 if previous<>h then raise exception 'This file batch was already imported with a different payload. Review before importing again.';end if;
 return jsonb_build_object('updated',0,'created',0,'retained',0,'skipped',jsonb_array_length(p_rows));end if;
 -- Serialize name resolution with manual catalogue writes; scope is one bounded batch.
 lock table public.materiales in share row exclusive mode;
 for x in select * from jsonb_to_recordset(p_rows) as t(sku text,name text,description text,category text,unit text,stock numeric,minimum numeric,alternatives text,remarks text) loop
  if nullif(btrim(x.name),'') is null or length(x.name)>2000 or nullif(btrim(x.unit),'') is null or length(x.unit)>50 or length(x.sku)>150 or x.stock<0 or x.minimum<0 or x.stock='NaN'::numeric or x.minimum='NaN'::numeric then raise exception 'Invalid material name, unit, SKU or quantity';end if;
  select id into cat from public.categorias where lower(btrim(nombre))=lower(btrim(x.category));
  if not found then raise exception 'Unknown category for %',x.name;end if;
  code:=nullif(upper(btrim(x.sku)),'');
  m:=null;
  if code is not null then
   select * into m from public.materiales where lower(btrim(id_material))=lower(code);
  end if;
  if m.id is null then
   select count(*) into matches from public.materiales where material_request_private.inventory_name_key(nombre)=material_request_private.inventory_name_key(x.name);
   if matches>1 then raise exception 'Ambiguous name: %. Supply the existing SKU.',x.name;end if;
   if matches=1 then
    select * into m from public.materiales where material_request_private.inventory_name_key(nombre)=material_request_private.inventory_name_key(x.name);
    if code is not null and lower(btrim(m.id_material)) is distinct from lower(code) then raise exception 'Name already exists with another SKU: %',x.name;end if;
   end if;
  end if;
  if m.id is not null then
   if material_request_private.inventory_unit_key(m.unidad_medida)<>material_request_private.inventory_unit_key(x.unit) then raise exception 'Unit mismatch for % (catalogue: %)',x.name,m.unidad_medida;end if;
   if m.id=any(used) then raise exception 'Repeated material: %',x.name;end if;
   if x.stock is not null or x.minimum is not null then
    update public.materiales set stock_actual=coalesce(x.stock,stock_actual),stock_minimo=coalesce(x.minimum,stock_minimo),updated_at=now() where id=m.id;
    n:=n+1;
   else retained:=retained+1;end if;
  else
   code:=coalesce(code,'IMP-'||upper(md5(material_request_private.inventory_name_key(x.name))));
   insert into public.materiales(id_material,nombre,descripcion,categoria_id,unidad_medida,stock_actual,stock_minimo,sku_alternativos,nota_revision)
   values(code,btrim(x.name),nullif(btrim(x.description),''),cat,case when material_request_private.inventory_unit_key(x.unit)='unit' then 'unit' else btrim(x.unit) end,coalesce(x.stock,0),coalesce(x.minimum,0),nullif(btrim(x.alternatives),''),nullif(btrim(x.remarks),'')) returning * into m;
   created:=created+1;
  end if;
  used:=array_append(used,m.id);
 end loop;
 insert into material_request_private.stock_import_batches(file_key,batch_no,applied_by,payload_hash) values(p_file_key,p_batch,auth.uid(),h);
 return jsonb_build_object('updated',n,'created',created,'retained',retained,'skipped',0);
end $$;
revoke all on function public.import_inventory_catalogue(text,integer,jsonb) from public,anon;
grant execute on function public.import_inventory_catalogue(text,integer,jsonb) to authenticated;
commit;
