begin;
-- Resolve new catalogue items in one transaction. Never adjust stock for project documents.
create function material_request_private.ensure_import_materials(p_rows jsonb,p_category integer,p_strict boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 if p_rows is null or jsonb_typeof(p_rows)<>'array' then raise exception 'Invalid material rows';end if;
 if jsonb_array_length(p_rows)>300 then raise exception 'Maximum 300 material rows per call';end if;
 if not exists(select 1 from public.categorias where id=p_category) then raise exception 'Select a valid category';end if;
 if exists(select 1 from jsonb_to_recordset(p_rows) x(sku text,name text,unit text)
 where nullif(btrim(sku),'') is null or length(sku)>150 or nullif(btrim(name),'') is null or length(name)>2000 or nullif(btrim(unit),'') is null or length(unit)>50)
 then raise exception 'New items require SKU, description and unit';end if;
 if p_strict and exists(select 1 from jsonb_to_recordset(p_rows) x(sku text,name text,unit text)
 group by lower(btrim(sku)) having count(distinct lower(btrim(name)))>1 or count(distinct lower(btrim(unit)))>1)
 then raise exception 'Conflicting details for the same SKU';end if;
 insert into public.materiales(id_material,nombre,descripcion,categoria_id,unidad_medida,stock_actual,stock_minimo)
 select distinct on (lower(btrim(x.sku))) upper(btrim(x.sku)),btrim(x.name),btrim(x.name),p_category,btrim(x.unit),0,0
 from rows from (jsonb_to_recordset(p_rows) as (sku text,name text,unit text)) with ordinality as x(sku,name,unit,ordinality)
 order by lower(btrim(x.sku)), (lower(btrim(x.unit))='unspecified'), x.ordinality
 on conflict do nothing;
 if p_strict and exists(select 1 from jsonb_to_recordset(p_rows) x(sku text,name text,unit text)
 join public.materiales m on lower(btrim(m.id_material))=lower(btrim(x.sku))
 where lower(btrim(m.unidad_medida))<>lower(btrim(x.unit)) or
 (lower(regexp_replace(btrim(m.nombre),'[[:space:]]+',' ','g'))<>lower(regexp_replace(btrim(x.name),'[[:space:]]+',' ','g')) and
 lower(regexp_replace(btrim(coalesce(m.descripcion,'')),'[[:space:]]+',' ','g'))<>lower(regexp_replace(btrim(x.name),'[[:space:]]+',' ','g'))))
 then raise exception 'A SKU already exists with different details. Refresh the catalogue and review.';end if;
 select coalesce(jsonb_agg(to_jsonb(m)||jsonb_build_object('categorias',jsonb_build_object('nombre',c.nombre,'icono',c.icono))),'[]'::jsonb) into result
 from public.materiales m left join public.categorias c on c.id=m.categoria_id
 where lower(btrim(m.id_material)) in (select lower(btrim(x.sku)) from jsonb_to_recordset(p_rows) x(sku text));
 return result;
end $$;
revoke all on function material_request_private.ensure_import_materials(jsonb,integer,boolean) from public,anon,authenticated;
create function public.ensure_document_import_materials(p_project integer,p_category integer,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.can_issue_documents() then raise exception using errcode='42501',message='Document authorization required';end if;
 if not exists(select 1 from public.proyectos where id=p_project and estado='activo') then raise exception 'Select an active project';end if;
 if not public.is_active_admin() and not exists(select 1 from public.project_members where project_id=p_project and user_id=auth.uid()) then raise exception using errcode='42501',message='Project access denied';end if;
 return material_request_private.ensure_import_materials(p_rows,p_category,true);
end $$;
revoke all on function public.ensure_document_import_materials(integer,integer,jsonb) from public,anon;
grant execute on function public.ensure_document_import_materials(integer,integer,jsonb) to authenticated;
create function public.import_project_history_with_catalog(p_project integer,p_rows jsonb,p_category integer,p_missing_unit text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; candidates jsonb; before_count integer; after_count integer;
begin
 if auth.uid() is null or not public.is_active_admin() then raise exception using errcode='42501',message='Administrator access required';end if;
 if nullif(btrim(p_missing_unit),'') is null or length(p_missing_unit)>50 then raise exception 'Specify the fallback unit';end if;
 -- Existing history function validates project mapping and transaction data first.
 r:=public.import_project_history(p_project,p_rows);
 select coalesce(jsonb_agg(jsonb_build_object('sku',x.sku,'name',x.description,'unit',coalesce(nullif(btrim(x.unit),''),btrim(p_missing_unit)))),'[]'::jsonb)
 into candidates from jsonb_to_recordset(p_rows) x(sku text,description text,unit text)
 where not exists(select 1 from public.materiales m where lower(btrim(m.id_material))=lower(btrim(x.sku)));
 if jsonb_array_length(candidates)>0 then
 perform material_request_private.ensure_import_materials(candidates,p_category,false);
 end if;
 return r;
end $$;
revoke all on function public.import_project_history_with_catalog(integer,jsonb,integer,text) from public,anon;
grant execute on function public.import_project_history_with_catalog(integer,jsonb,integer,text) to authenticated;
commit;
