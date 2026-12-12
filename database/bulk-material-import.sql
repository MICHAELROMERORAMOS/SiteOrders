begin;
create table public.project_material_history(
 id bigint generated always as identity primary key,
 project_id integer not null references public.proyectos(id),
 source text not null check(source in ('sage','template')),
 company text not null, source_account text not null, reference text not null,
 transaction_date date not null, sku text not null, description text not null,
 unit text, quantity numeric not null check(quantity<>0),
 occurrence integer not null check(occurrence>0),
 fingerprint text not null, imported_by uuid not null references public.profiles(id),
 imported_at timestamptz not null default now(), remarks text,
 unique(project_id,fingerprint,occurrence)
);
alter table public.project_material_history enable row level security;
revoke all on public.project_material_history from public,anon,authenticated;
grant select on public.project_material_history to authenticated;
create policy so_history_read on public.project_material_history for select to authenticated using(
 (select public.is_active_admin()) or (select public.is_active_store()) or
 ((select public.is_active_supervisor()) and public.supervisor_has_project(project_id))
);
create index so_history_project_date on public.project_material_history(project_id,transaction_date desc,id desc);
create index so_history_project_sku on public.project_material_history(project_id,sku);
create view public.project_material_history_summary with (security_invoker=true) as
select project_id,sku,unit,max(description) as description,
 coalesce(sum(quantity) filter(where quantity>0),0) as positive_quantity,
 coalesce(sum(quantity) filter(where quantity<0),0) as negative_quantity,
 sum(quantity) as net_quantity
from public.project_material_history group by project_id,sku,unit;
revoke all on public.project_material_history_summary from public,anon,authenticated;
grant select on public.project_material_history_summary to authenticated;
create unique index so_history_sage_unique_source on public.project_material_history(fingerprint,occurrence) where source='sage';
create table material_request_private.stock_import_batches(
 file_key text not null, batch_no integer not null, applied_by uuid not null, applied_at timestamptz not null default now(),
 payload_hash text not null, primary key(file_key,batch_no)
);
alter table material_request_private.stock_import_batches enable row level security;
revoke all on material_request_private.stock_import_batches from public,anon,authenticated;
create function public.import_project_history(p_project integer,p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if auth.uid() is null or not public.is_active_admin() then raise exception using errcode='42501',message='Administrator access required';end if;
 if not exists(select 1 from public.proyectos where id=p_project) then raise exception 'Unknown project';end if;
 if p_rows is null or jsonb_typeof(p_rows)<>'array' then raise exception 'Invalid rows';end if;
 if jsonb_array_length(p_rows) not between 1 and 250 then raise exception '1–250 rows per batch';end if;
 if exists(select 1 from jsonb_to_recordset(p_rows) as x(source text,company text,source_account text,reference text,transaction_date date,sku text,description text,unit text,quantity numeric,occurrence integer,remarks text) where source is null or source not in ('sage','template') or nullif(btrim(reference),'') is null or transaction_date is null or nullif(btrim(sku),'') is null or btrim(sku)='...' or upper(btrim(sku)) in ('LAB1','LAB2') or nullif(btrim(description),'') is null or quantity is null or quantity=0 or occurrence is null or occurrence<1 or length(sku)>150 or length(description)>2000) then raise exception 'Invalid history row';end if;
 if exists(select 1 from jsonb_to_recordset(p_rows) x(source text,source_account text) join public.proyectos p on p.id=p_project where x.source='sage' and upper(btrim(x.source_account)) ~ '^C?[0-9]{2}[._-][0-9]{1,3}([[:space:]]|$)' and regexp_replace(substring(upper(btrim(x.source_account)) from '^C?[0-9]{2}[._-][0-9]{1,3}'),'[C._-]','','g') <> regexp_replace(upper(btrim(p.codigo)),'[C._-]','','g')) then raise exception 'Destination project code does not match Sage';end if;
 -- Preserve a Sage project group in one destination, including when a duplicate SiteOrders code exists.
 perform pg_advisory_xact_lock(hashtext('siteorders-history-import'));
 if exists(select 1 from jsonb_to_recordset(p_rows) x(source text,source_account text)
 join public.project_material_history h on h.source='sage' and h.project_id<>p_project and
 regexp_replace(substring(upper(btrim(h.source_account)) from '^C?[0-9]{2}[._-][0-9]{1,3}'),'[C._-]','','g') =
 regexp_replace(substring(upper(btrim(x.source_account)) from '^C?[0-9]{2}[._-][0-9]{1,3}'),'[C._-]','','g')
 where x.source='sage') then raise exception 'This Sage project already has a different destination in SiteOrders';end if;
 insert into public.project_material_history(project_id,source,company,source_account,reference,transaction_date,sku,description,unit,quantity,occurrence,fingerprint,imported_by,remarks)
 select p_project,x.source,coalesce(x.company,''),coalesce(x.source_account,''),btrim(x.reference),x.transaction_date,upper(btrim(x.sku)),btrim(x.description),coalesce(nullif(btrim(x.unit),''),m.unidad_medida),x.quantity,x.occurrence,
 md5(jsonb_build_array(x.source,lower(btrim(coalesce(x.company,''))),lower(btrim(coalesce(x.source_account,''))),btrim(x.reference),x.transaction_date,upper(btrim(x.sku)),btrim(x.description),trim_scale(x.quantity),coalesce(x.remarks,''))::text),auth.uid(),x.remarks
 from jsonb_to_recordset(p_rows) as x(source text,company text,source_account text,reference text,transaction_date date,sku text,description text,unit text,quantity numeric,occurrence integer,remarks text)
 left join public.materiales m on lower(btrim(m.id_material))=lower(btrim(x.sku))
 on conflict do nothing;
 get diagnostics n=row_count;
 return jsonb_build_object('inserted',n,'skipped',jsonb_array_length(p_rows)-n);
end $$;
revoke all on function public.import_project_history(integer,jsonb) from public,anon;
grant execute on function public.import_project_history(integer,jsonb) to authenticated;
create function public.import_stock_snapshot(p_file_key text,p_batch integer,p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare previous text; h text:=md5(p_rows::text);
begin
 if auth.uid() is null or not public.is_active_admin() then raise exception using errcode='42501',message='Administrator access required';end if;
 if p_file_key is null or p_file_key !~ '^[a-f0-9]{64}$' or p_batch is null or p_batch<0 then raise exception 'Invalid import key';end if;
 if p_rows is null or jsonb_typeof(p_rows)<>'array' then raise exception 'Invalid rows';end if;
 if jsonb_array_length(p_rows) not between 1 and 250 then raise exception '1–250 rows per batch';end if;
 perform pg_advisory_xact_lock(hashtext('siteorders-stock-import'));
 select payload_hash into previous from material_request_private.stock_import_batches where file_key=p_file_key and batch_no=p_batch;
 if found then
 if previous<>h then raise exception 'Import key already used with different rows';end if;
 return jsonb_build_object('updated',0,'skipped',jsonb_array_length(p_rows));end if;
 if exists(select 1 from jsonb_to_recordset(p_rows) x(sku text,name text,description text,category text,unit text,stock numeric,minimum numeric,alternatives text,remarks text) left join public.materiales m on lower(btrim(m.id_material))=lower(btrim(x.sku)) left join public.categorias c on lower(c.nombre)=lower(btrim(x.category)) where nullif(btrim(x.sku),'') is null or x.stock is null or x.stock<0 or x.minimum<0 or (m.id is null and (nullif(btrim(x.name),'') is null or nullif(btrim(x.unit),'') is null or c.id is null)) or (m.id is not null and nullif(btrim(x.unit),'') is not null and lower(btrim(x.unit))<>lower(btrim(m.unidad_medida)))) then raise exception 'Invalid stock row, unknown category or unit mismatch';end if;
 if exists(select 1 from jsonb_array_elements(p_rows) x group by upper(btrim(x->>'sku')) having count(*)>1) then raise exception 'Duplicate SKU';end if;
 update public.materiales m set stock_actual=x.stock,stock_minimo=coalesce(x.minimum,m.stock_minimo),updated_at=now()
 from jsonb_to_recordset(p_rows) x(sku text,stock numeric,minimum numeric) where lower(btrim(m.id_material))=lower(btrim(x.sku));
 insert into public.materiales(id_material,nombre,descripcion,categoria_id,unidad_medida,stock_actual,stock_minimo,sku_alternativos,nota_revision)
 select upper(btrim(x.sku)),btrim(x.name),nullif(btrim(x.description),''),c.id,btrim(x.unit),x.stock,coalesce(x.minimum,0),x.alternatives,x.remarks
 from jsonb_to_recordset(p_rows) x(sku text,name text,description text,category text,unit text,stock numeric,minimum numeric,alternatives text,remarks text) join public.categorias c on lower(c.nombre)=lower(btrim(x.category))
 where not exists(select 1 from public.materiales m where lower(btrim(m.id_material))=lower(btrim(x.sku)));
 insert into material_request_private.stock_import_batches(file_key,batch_no,applied_by,payload_hash) values(p_file_key,p_batch,auth.uid(),h);
 return jsonb_build_object('updated',jsonb_array_length(p_rows),'skipped',0);
end $$;
revoke all on function public.import_stock_snapshot(text,integer,jsonb) from public,anon;
grant execute on function public.import_stock_snapshot(text,integer,jsonb) to authenticated;
commit;
