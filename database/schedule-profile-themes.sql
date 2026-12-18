begin;
alter table public.profiles drop constraint profiles_document_theme_check, add constraint profiles_document_theme_check check(document_theme in ('orange','ocean','forest','violet','slate','midnight','charcoal','light','teal','aubergine'));
CREATE OR REPLACE FUNCTION public.save_my_document_profile(p_initials text, p_theme text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid:=auth.uid(); v_code text; v_result jsonb;
begin
  if v_id is null or not public.is_active_user() then
    raise exception using errcode='42501',message='Active user required.';
  end if;
  if p_theme is null or p_theme not in ('orange','ocean','forest','violet','slate','midnight','charcoal','light','teal','aubergine') then
    raise exception using errcode='22023',message='Invalid theme.';
  end if;
  v_code:=upper(nullif(btrim(p_initials),''));
  if v_code is not null then
    if v_code !~ '^[A-Z0-9]{2,6}$' then
      raise exception using errcode='22023',message='Identifier must have 2–6 letters or digits.';
    end if;
    insert into material_request_private.document_initials_history(initials,user_id)
    values(v_code,v_id) on conflict(initials) do nothing;
    if not exists(select 1 from material_request_private.document_initials_history where initials=v_code and user_id=v_id) then
      raise exception using errcode='23505',message='This identifier belongs to another user.';
    end if;
  end if;
  update public.profiles set document_initials=coalesce(v_code,document_initials),document_theme=p_theme
  where id=v_id returning jsonb_build_object('document_initials',document_initials,'document_theme',document_theme) into v_result;
  return v_result;
end $function$;
commit;
