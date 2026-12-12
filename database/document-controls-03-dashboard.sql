-- Apply after document-controls-01-access.sql and document-controls-02-numbering.sql.
begin;
create or replace function public.get_order_dashboard_v3()
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
 'total',count(*),
 'pending',count(*) filter(where status='pending'),
 'active',count(*) filter(where status in ('approved','awaiting_receipt','partial')),
 'recent',(select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc),'[]'::jsonb)
 from (select id,order_number,document_name,project_name_snapshot,requested_by_name,delivery_date,status,urgencia,created_at,revision
 from public.pedidos order by created_at desc,id desc limit 6) x))
 from public.pedidos;
$$;
revoke all on function public.get_order_dashboard_v3() from public,anon;
grant execute on function public.get_order_dashboard_v3() to authenticated;
commit;
