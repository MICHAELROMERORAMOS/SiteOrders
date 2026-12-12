begin;
-- Real request edits only; return/allocation already compare persisted content.
CREATE OR REPLACE FUNCTION public.update_material_request_v2(p_order_id integer, p_project_id integer, p_requested_for uuid, p_notes text, p_urgency text, p_delivery_date date, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor public.profiles%rowtype;
  v_order public.pedidos%rowtype;
  v_allowed boolean:=false;
begin
  select * into v_actor from public.profiles where id=auth.uid() and status='activo';
  if not found or not public.can_issue_documents() then raise exception using errcode='42501',message='Document authorization required.'; end if;
  select * into v_order from public.pedidos where id=p_order_id for update;
  if not found then raise exception using errcode='P0002',message='Order not found.'; end if;
  if exists(select 1 from public.order_dispatches where pedido_id=p_order_id) then
    raise exception using errcode='22023',message='The order cannot be edited after Store has dispatched material.';
  end if;
  if p_project_id is distinct from v_order.project_id or p_requested_for is distinct from v_order.user_id then
    raise exception using errcode='22023',message='Project and receiver cannot be changed after the order number has been assigned.';
  end if;

  if v_actor.role='encargado' then v_allowed:=(v_order.user_id=auth.uid() and v_order.status='pending');
  elsif v_actor.role='supervisor' then v_allowed:=(v_order.status in ('pending','approved') and public.supervisor_has_project(v_order.project_id));
  elsif v_actor.role='admin' then v_allowed:=v_order.status in ('pending','approved'); end if;
  if not v_allowed then raise exception using errcode='42501',message='You cannot edit this order.'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then
    raise exception using errcode='22023',message='At least one material is required.';
  end if;

  if exists(select 1 from jsonb_array_elements(p_items) x
      where coalesce(x->>'material_id','') !~ '^[0-9]+$'
        or coalesce(x->>'cantidad','') !~ '^[0-9]+([.][0-9]+)?$'
        or (x->>'cantidad')::numeric<=0) then raise exception 'Invalid material line'; end if;
  if exists(select 1 from jsonb_array_elements(p_items) x group by (x->>'material_id')::integer having count(*)>1) then raise exception 'Duplicate material'; end if;
  if (select count(*) from jsonb_array_elements(p_items) x join public.materiales m on m.id=(x->>'material_id')::integer)<>jsonb_array_length(p_items) then raise exception 'Unknown material'; end if;
  p_urgency:=lower(coalesce(nullif(btrim(p_urgency),''),'normal'));
  if p_urgency not in ('normal','urgent','critical') then raise exception 'Invalid urgency.'; end if;
  if v_order.urgencia is not distinct from p_urgency
    and v_order.delivery_date is not distinct from p_delivery_date
    and nullif(btrim(v_order.notas),'') is not distinct from nullif(btrim(p_notes),'')
    and (select jsonb_agg(jsonb_build_array(i.material_id,i.cantidad,coalesce(nullif(btrim(coalesce(i.observation,i.notas)),''),'')) order by i.line_number,i.id) from public.pedido_items i where i.pedido_id=p_order_id)
      is not distinct from (select jsonb_agg(jsonb_build_array((x.value->>'material_id')::integer,(x.value->>'cantidad')::numeric,coalesce(nullif(btrim(x.value->>'notas'),''),'')) order by x.ordinality) from jsonb_array_elements(p_items) with ordinality x(value,ordinality))
  then return jsonb_build_object('id',p_order_id,'status',v_order.status,'revision',v_order.revision,'changed',false); end if;
  update public.pedidos set urgencia=lower(coalesce(nullif(btrim(p_urgency),''),'normal')),delivery_date=p_delivery_date,notas=nullif(btrim(p_notes),'') where id=p_order_id;

  delete from public.pedido_items where pedido_id=p_order_id;
  insert into public.pedido_items(
    pedido_id,material_id,cantidad,notas,line_number,material_code_snapshot,material_name_snapshot,
    description_snapshot,unit_snapshot,supplier,quantity_delivered,quantity_received,required_date,observation
  )
  select p_order_id,m.id,(x.value->>'cantidad')::numeric,coalesce(x.value->>'notas',''),x.ordinality::integer,
    m.id_material,m.nombre,m.descripcion,m.unidad_medida,v_order.supplier,0,0,p_delivery_date,nullif(btrim(x.value->>'notas'),'')
  from jsonb_array_elements(p_items) with ordinality x(value,ordinality)
  join public.materiales m on m.id=(x.value->>'material_id')::integer;

  insert into public.order_activity(pedido_id,actor_id,action,details)
  values(p_order_id,auth.uid(),'updated',jsonb_build_object('actor_name',v_actor.full_name,'message',coalesce(v_actor.full_name,'User')||' edited the material request.'));
  return jsonb_build_object('id',p_order_id,'status',v_order.status,'revision',v_order.revision+1,'changed',true);
end;
$function$
;
-- Establish a baseline for legacy submitted returns, without changing their revision or reference.
alter table public.material_returns disable trigger assign_material_return_sequence;
alter table public.material_returns disable trigger zz_guard_material_return;
alter table public.material_returns disable trigger snapshot_material_return_project;
update public.material_returns r set issued_hash=(
 select md5(jsonb_build_object('project',r.project_id,'date',r.return_date,'items',coalesce(jsonb_agg(jsonb_build_array(i.material_id,i.sku_snapshot,i.description_snapshot,i.unit_snapshot,i.quantity) order by i.id),'[]'::jsonb))::text)
 from public.material_return_items i where i.return_id=r.id)
where r.status='submitted' and r.project_sequence is not null and r.issued_hash is null;
alter table public.material_returns enable trigger snapshot_material_return_project;
alter table public.material_returns enable trigger zz_guard_material_return;
alter table public.material_returns enable trigger assign_material_return_sequence;
-- Prevent case/whitespace variants across every insertion path, including Inventory.
create unique index uq_so_material_sku_normalized on public.materiales(lower(btrim(id_material))) where nullif(btrim(id_material),'') is not null;
create or replace function public.quick_create_document_material(p_project_id integer,p_sku text,p_name text,p_description text,p_category_id integer,p_unit text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare m public.materiales%rowtype; a public.profiles%rowtype; c public.categorias%rowtype;
begin
 if auth.uid() is null or not public.can_issue_documents() then raise exception using errcode='42501',message='Document authorization required.'; end if;
 select * into a from public.profiles where id=auth.uid();
 if not exists(select 1 from public.proyectos where id=p_project_id and estado='activo') then raise exception 'Select an active project.'; end if;
 if a.role<>'admin' and not exists(select 1 from public.project_members where user_id=a.id and project_id=p_project_id) then raise exception using errcode='42501',message='Project access denied.'; end if;
 p_sku:=upper(btrim(p_sku));p_name:=btrim(p_name);p_unit:=btrim(p_unit);
 if coalesce(length(p_sku),0) not between 1 and 100 or coalesce(length(p_name),0) not between 1 and 250 or coalesce(length(p_unit),0) not between 1 and 30 or coalesce(length(p_description),0)>1000 then raise exception 'Enter a valid SKU, material name and unit.'; end if;
 select * into c from public.categorias where id=p_category_id;
 if not found then raise exception 'Select a category.'; end if;
 begin
  insert into public.materiales(id_material,nombre,descripcion,categoria_id,unidad_medida,stock_actual,stock_minimo)
  values(p_sku,p_name,nullif(btrim(p_description),''),c.id,p_unit,0,0) returning * into m;
 exception when unique_violation then
  raise exception using errcode='23505',message='Material ID already exists. Select the existing material instead.';
 end;
 return to_jsonb(m)||jsonb_build_object('categorias',jsonb_build_object('nombre',c.nombre,'icono',c.icono));
end $$;
revoke all on function public.quick_create_document_material(integer,text,text,text,integer,text) from public,anon;
grant execute on function public.quick_create_document_material(integer,text,text,text,integer,text) to authenticated;
commit;
