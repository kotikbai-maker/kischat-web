-- KisChat Beta 15 · 013: коллекционные ники в профиле — цена покупки,
-- описание и покупатель в get_kischat_user_usernames; поиск пользователей
-- по любому купленному коллекционному нику.
-- Запустить один раз в Supabase SQL Editor после 010 (и 011, 012).

create or replace function public.get_kischat_user_usernames(p_user_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_target uuid := coalesce(p_user_id, v_uid);
  v_current text := '';
  v_buyer jsonb;
  v_equipped jsonb;
  v_collection jsonb;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;
  if v_target is null then
    raise exception 'Пользователь не указан.';
  end if;

  select lower(coalesce(p.username, '')),
         jsonb_build_object(
           'id', p.id,
           'username', lower(coalesce(p.username, '')),
           'display_name', coalesce(nullif(btrim(p.display_name), ''), nullif(p.username, ''), 'Пользователь')
         )
    into v_current, v_buyer
    from public.profiles p
   where p.id = v_target;
  if not found then
    raise exception 'Пользователь не найден.';
  end if;

  select jsonb_build_object(
    'id', cu.id,
    'username', cu.username,
    'caption', cu.caption,
    'rarity', cu.rarity,
    'acquired_at', cu.acquired_at,
    'acquired_price', cu.acquired_price,
    'buyer', v_buyer,
    'equipped', (cu.username = v_current),
    'is_mine', (cu.user_id = v_uid)
  )
  into v_equipped
  from public.kischat_collectible_usernames cu
  where cu.user_id = v_target
    and cu.username = v_current;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', cu.id,
      'username', cu.username,
      'caption', cu.caption,
      'rarity', cu.rarity,
      'acquired_at', cu.acquired_at,
      'acquired_price', cu.acquired_price,
      'buyer', v_buyer,
      'equipped', (cu.username = v_current),
      'is_mine', (cu.user_id = v_uid)
    )
    order by (cu.username = v_current) desc, cu.acquired_at desc
  ), '[]'::jsonb)
  into v_collection
  from public.kischat_collectible_usernames cu
  where cu.user_id = v_target;

  return jsonb_build_object(
    'user_id', v_target,
    'current_username', v_current,
    'buyer', v_buyer,
    'equipped', v_equipped,
    'collection', coalesce(v_collection, '[]'::jsonb)
  );
end;
$$;

-- Поиск пользователей по любому купленному ими коллекционному нику.
-- Возвращает те же поля профиля, что и обычный поиск, плюс matched_usernames.
create or replace function public.search_kischat_collectible_users(p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_term text := btrim(coalesce(p_query, ''));
  v_nick text := lower(regexp_replace(btrim(coalesce(p_query, '')), '^@+', ''));
  v_pattern text;
  v_result jsonb;
begin
  if char_length(v_term) < 2 or v_nick = '' then
    return '[]'::jsonb;
  end if;

  v_pattern := '%' || replace(replace(replace(v_nick, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', x.id,
             'username', x.username,
             'display_name', x.display_name,
             'avatar_url', x.avatar_url,
             'avatar_frame_id', x.avatar_frame_id,
             'emoji_status', x.emoji_status,
             'last_seen_at', x.last_seen_at,
             'matched_usernames', x.matched_usernames
           )
           order by x.display_name nulls last, x.username nulls last
         ), '[]'::jsonb)
    into v_result
    from (
      select p.id,
             p.username,
             p.display_name,
             to_jsonb(p)->>'avatar_url' as avatar_url,
             to_jsonb(p)->>'avatar_frame_id' as avatar_frame_id,
             to_jsonb(p)->>'emoji_status' as emoji_status,
             to_jsonb(p)->>'last_seen_at' as last_seen_at,
             (
               select jsonb_agg(cu.username order by cu.username)
                 from public.kischat_collectible_usernames cu
                where cu.user_id = p.id
                  and cu.username ilike v_pattern escape '\'
             ) as matched_usernames
        from public.profiles p
       where exists (
         select 1
           from public.kischat_collectible_usernames cu
          where cu.user_id = p.id
            and cu.username ilike v_pattern escape '\'
       )
       order by p.display_name nulls last, p.username nulls last
       limit 30
    ) x;

  return coalesce(v_result, '[]'::jsonb);
end;
$$;

revoke all on function public.get_kischat_user_usernames(uuid) from public, anon;
revoke all on function public.search_kischat_collectible_users(text) from public, anon;
grant execute on function public.get_kischat_user_usernames(uuid) to authenticated;
grant execute on function public.search_kischat_collectible_users(text) to authenticated;
