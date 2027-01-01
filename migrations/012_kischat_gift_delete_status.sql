-- KisChat Beta 13 · 012: удаление подарков с подтверждением на клиенте,
-- «носить» подарок как статус рядом с ником (вместо эмодзи-статуса),
-- список полученных подарков с id события и RPC статуса подарка в профиле.
-- Запустить один раз в Supabase SQL Editor после 011.

/* ==========================================================================
   PROFILE GIFT STATUS TABLE
   ========================================================================== */

create table if not exists public.kischat_profile_gift_status (
  user_id uuid primary key,
  kind text not null check (kind in ('limited', 'self', 'event')),
  ref text not null check (char_length(ref) between 1 and 120),
  updated_at timestamptz not null default now()
);

alter table public.kischat_profile_gift_status enable row level security;
revoke all on public.kischat_profile_gift_status from public, anon, authenticated;

/* ==========================================================================
   RECEIVED GIFTS + DELETION
   ========================================================================== */

-- Полученные обычные подарки (события из kischat_gift_events) с id для удаления.
create or replace function public.get_kischat_received_gifts(
  p_user_id uuid default null,
  p_sort text default 'date'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_target uuid := coalesce(p_user_id, v_uid);
  v_sort text := lower(btrim(coalesce(p_sort, 'date')));
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;
  if v_target is null then
    raise exception 'Пользователь не указан.';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', e.id,
      'gift_id', e.gift_id,
      'gift_title', coalesce(c.title, 'Подарок'),
      'gift_emoji', coalesce(c.emoji, '🎁'),
      'model_path', coalesce(c.model_path, ''),
      'price', coalesce(e.price, c.price, 0),
      'sender_id', e.sender_id,
      'sender_display_name', coalesce(sp.display_name, ''),
      'sender_username', coalesce(sp.username, ''),
      'recipient_id', e.recipient_id,
      'created_at', e.created_at,
      'self_purchase', false,
      'is_mine', (e.recipient_id = v_uid),
      'can_delete', (e.recipient_id = v_uid)
    )
    order by
      case when v_sort = 'price' then coalesce(e.price, c.price, 0) else 0 end desc,
      e.created_at desc,
      e.id desc
  ), '[]'::jsonb)
  into v_result
  from public.kischat_gift_events e
  left join public.kischat_gift_catalog c on c.gift_id::text = e.gift_id::text
  left join public.profiles sp on sp.id = e.sender_id
  where e.recipient_id = v_target;

  return v_result;
end;
$$;

-- Удалить подарок, купленный себе. Чужой или отсутствующий — ошибка.
create or replace function public.delete_kischat_self_gift(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_deleted uuid;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;
  if p_id is null then
    raise exception 'Подарок не указан.';
  end if;

  delete from public.kischat_self_gifts
   where id = p_id
     and user_id = v_uid
  returning id into v_deleted;

  if v_deleted is null then
    raise exception 'Подарок не найден.';
  end if;

  delete from public.kischat_profile_gift_status
   where user_id = v_uid
     and kind = 'self'
     and ref = v_deleted::text;

  return jsonb_build_object('deleted', true, 'id', v_deleted, 'kind', 'self');
end;
$$;

-- Удалить полученный обычный подарок (запись-событие). Только получатель.
create or replace function public.delete_kischat_received_gift(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_deleted uuid;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;
  if p_id is null then
    raise exception 'Подарок не указан.';
  end if;

  delete from public.kischat_gift_events
   where id = p_id
     and recipient_id = v_uid
  returning id into v_deleted;

  if v_deleted is null then
    raise exception 'Подарок не найден.';
  end if;

  delete from public.kischat_profile_gift_status
   where user_id = v_uid
     and kind = 'event'
     and ref = v_deleted::text;

  return jsonb_build_object('deleted', true, 'id', v_deleted, 'kind', 'event');
end;
$$;

/* ==========================================================================
   PROFILE GIFT STATUS RPCs
   ========================================================================== */

-- Публичный статус-подарок рядом с ником: сам подарок, эмодзи, подпись,
-- 3D-модель и оформление (для лимитированного — его личный цвет и эмодзи).
create or replace function public.get_kischat_profile_gift_status(p_user_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_target uuid := coalesce(p_user_id, v_uid);
  v_status public.kischat_profile_gift_status%rowtype;
  v_empty jsonb;
  v_emoji text := '';
  v_label text := '';
  v_title text := '';
  v_model text := '';
  v_color text := '';
  v_emojis jsonb := '[]'::jsonb;
  v_extra jsonb := '{}'::jsonb;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;
  if v_target is null then
    raise exception 'Пользователь не указан.';
  end if;

  v_empty := jsonb_build_object(
    'active', false,
    'user_id', v_target,
    'kind', null,
    'ref', null,
    'emoji', '',
    'label', '',
    'title', '',
    'model_path', '',
    'color', '',
    'wear_emojis', '[]'::jsonb
  );

  select * into v_status
    from public.kischat_profile_gift_status
   where user_id = v_target;
  if not found then
    return v_empty;
  end if;

  if v_status.kind = 'limited' then
    select
      c.title,
      '#' || lpad(g.serial_number::text, 3, '0'),
      coalesce(c.model_path, ''),
      coalesce(g.wear_color, c.wear_color),
      to_jsonb(coalesce(g.wear_emojis, c.wear_emojis)),
      jsonb_build_object(
        'gift_id', g.id,
        'collection_id', c.id,
        'rarity', c.rarity,
        'serial_number', g.serial_number
      )
    into v_title, v_label, v_model, v_color, v_emojis, v_extra
    from public.kischat_limited_worn w
    join public.kischat_limited_gifts g on g.id = w.gift_id and g.owner_id = w.user_id
    join public.kischat_limited_collections c on c.id = g.collection_id
    where w.user_id = v_target
      and g.id::text = v_status.ref;

    if not found then
      return v_empty;
    end if;
    v_emoji := case v_extra->>'rarity'
      when 'mythic' then '👑'
      when 'legendary' then '🔥'
      when 'epic' then '💎'
      when 'rare' then '✨'
      else '🎁'
    end;
  elsif v_status.kind = 'self' then
    select s.title, s.emoji, s.model_path
      into v_title, v_emoji, v_model
      from public.kischat_self_gifts s
     where s.id::text = v_status.ref
       and s.user_id = v_target;
    if not found then
      return v_empty;
    end if;
    v_label := 'Подарок';
  elsif v_status.kind = 'event' then
    select
      coalesce(c.title, 'Подарок'),
      coalesce(c.emoji, '🎁'),
      coalesce(c.model_path, '')
      into v_title, v_emoji, v_model
      from public.kischat_gift_events e
      left join public.kischat_gift_catalog c on c.gift_id::text = e.gift_id::text
     where e.id::text = v_status.ref
       and e.recipient_id = v_target;
    if not found then
      return v_empty;
    end if;
    v_label := 'Подарок';
  else
    return v_empty;
  end if;

  return jsonb_build_object(
    'active', true,
    'user_id', v_target,
    'kind', v_status.kind,
    'ref', v_status.ref,
    'emoji', coalesce(v_emoji, '🎁'),
    'label', coalesce(v_label, ''),
    'title', coalesce(v_title, ''),
    'model_path', coalesce(v_model, ''),
    'color', coalesce(v_color, ''),
    'wear_emojis', coalesce(v_emojis, '[]'::jsonb),
    'updated_at', v_status.updated_at
  ) || v_extra;
end;
$$;

-- Надеть подарок как статус рядом с ником (вместо эмодзи-статуса).
-- kind: 'limited' (только свой лимитированный, сразу надевается),
--       'self' (купленный себе), 'event' (полученный обычный подарок).
create or replace function public.set_kischat_profile_gift_status(
  p_kind text,
  p_ref text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_ref text := btrim(coalesce(p_ref, ''));
  v_gift public.kischat_limited_gifts%rowtype;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;
  if v_ref = '' then
    raise exception 'Подарок не указан.';
  end if;
  if v_kind not in ('limited', 'self', 'event') then
    raise exception 'Неизвестный тип подарка.';
  end if;

  if v_kind = 'limited' then
    select * into v_gift
      from public.kischat_limited_gifts
     where id::text = v_ref
       and owner_id = v_uid;
    if not found then
      raise exception 'Надеть можно только свой лимитированный подарок.';
    end if;

    delete from public.kischat_limited_worn
     where user_id = v_uid or gift_id = v_gift.id;

    insert into public.kischat_limited_worn (user_id, gift_id, collection_id, worn_at)
    values (v_uid, v_gift.id, v_gift.collection_id, now());
  elsif v_kind = 'self' then
    perform 1 from public.kischat_self_gifts
     where id::text = v_ref
       and user_id = v_uid;
    if not found then
      raise exception 'Подарок не найден.';
    end if;
  else
    perform 1 from public.kischat_gift_events
     where id::text = v_ref
       and recipient_id = v_uid;
    if not found then
      raise exception 'Подарок не найден.';
    end if;
  end if;

  insert into public.kischat_profile_gift_status (user_id, kind, ref, updated_at)
  values (v_uid, v_kind, v_ref, now())
  on conflict (user_id) do update
    set kind = excluded.kind,
        ref = excluded.ref,
        updated_at = now();

  return public.get_kischat_profile_gift_status(v_uid);
end;
$$;

-- Снять подарок-статус. Если это был лимитированный подарок — снимаем и «ношение».
create or replace function public.clear_kischat_profile_gift_status()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_status public.kischat_profile_gift_status%rowtype;
  v_cleared boolean := false;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;

  delete from public.kischat_profile_gift_status
   where user_id = v_uid
  returning * into v_status;
  if found then
    v_cleared := true;
    if v_status.kind = 'limited' then
      delete from public.kischat_limited_worn where user_id = v_uid;
    end if;
  end if;

  return jsonb_build_object(
    'cleared', v_cleared,
    'active', false,
    'user_id', v_uid,
    'kind', case when v_cleared then v_status.kind else null end,
    'ref', case when v_cleared then v_status.ref else null end
  );
end;
$$;

/* ==========================================================================
   WEAR / UNWEAR INTEGRATION
   ========================================================================== */

-- Любая смена владельца (передача, продажа) снимает подарок с профиля
-- и очищает статус-подарок, если он ссылался на этот экземпляр.
create or replace function public.kischat_limited_clear_worn_on_owner_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.owner_id is distinct from old.owner_id then
    delete from public.kischat_limited_worn where gift_id = new.id;
    delete from public.kischat_profile_gift_status
     where kind = 'limited'
       and ref = new.id::text;
  end if;
  return new;
end;
$$;

revoke all on function public.kischat_limited_clear_worn_on_owner_change() from public, anon, authenticated;

drop trigger if exists kischat_limited_gifts_clear_worn on public.kischat_limited_gifts;
create trigger kischat_limited_gifts_clear_worn
  after update of owner_id on public.kischat_limited_gifts
  for each row execute function public.kischat_limited_clear_worn_on_owner_change();

-- «Носить»: личное оформление экземпляра + статус-подарок рядом с ником.
create or replace function public.wear_kischat_limited_gift(p_gift_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_gift public.kischat_limited_gifts%rowtype;
  v_col public.kischat_limited_collections%rowtype;
  v_row public.kischat_limited_worn%rowtype;
  v_color text;
  v_emojis text[];
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;
  if p_gift_id is null then
    raise exception 'Подарок не указан.';
  end if;

  select * into v_gift
    from public.kischat_limited_gifts
   where id = p_gift_id;
  if not found then
    raise exception 'Подарок не найден.';
  end if;
  if v_gift.owner_id <> v_uid then
    raise exception 'Надеть на профиль можно только свой подарок.';
  end if;

  select * into v_col
    from public.kischat_limited_collections
   where id = v_gift.collection_id;
  if not found then
    raise exception 'Коллекция не найдена.';
  end if;

  v_color := coalesce(v_gift.wear_color, v_col.wear_color);
  v_emojis := coalesce(v_gift.wear_emojis, v_col.wear_emojis);

  delete from public.kischat_limited_worn
   where user_id = v_uid or gift_id = p_gift_id;

  insert into public.kischat_limited_worn (user_id, gift_id, collection_id, worn_at)
  values (v_uid, v_gift.id, v_col.id, now())
  returning * into v_row;

  insert into public.kischat_profile_gift_status (user_id, kind, ref, updated_at)
  values (v_uid, 'limited', v_gift.id::text, now())
  on conflict (user_id) do update
    set kind = 'limited',
        ref = excluded.ref,
        updated_at = now();

  return jsonb_build_object(
    'worn', true,
    'gift_id', v_gift.id,
    'collection_id', v_col.id,
    'title', v_col.title,
    'rarity', v_col.rarity,
    'serial_number', v_gift.serial_number,
    'serial_label', '#' || lpad(v_gift.serial_number::text, 3, '0'),
    'wear_color', v_color,
    'wear_emojis', to_jsonb(v_emojis),
    'appearance_custom', v_gift.appearance_custom,
    'worn_at', v_row.worn_at
  );
end;
$$;

-- Снять надетый лимитированный подарок и его статус рядом с ником.
create or replace function public.unwear_kischat_limited_gift()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_prev uuid;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;

  delete from public.kischat_limited_worn
   where user_id = v_uid
  returning gift_id into v_prev;

  delete from public.kischat_profile_gift_status
   where user_id = v_uid
     and kind = 'limited';

  return jsonb_build_object(
    'worn', false,
    'gift_id', v_prev,
    'removed', (v_prev is not null)
  );
end;
$$;

/* ==========================================================================
   GRANTS
   ========================================================================== */

revoke all on function public.get_kischat_received_gifts(uuid, text) from public, anon;
revoke all on function public.delete_kischat_self_gift(uuid) from public, anon;
revoke all on function public.delete_kischat_received_gift(uuid) from public, anon;
revoke all on function public.get_kischat_profile_gift_status(uuid) from public, anon;
revoke all on function public.set_kischat_profile_gift_status(text, text) from public, anon;
revoke all on function public.clear_kischat_profile_gift_status() from public, anon;
revoke all on function public.wear_kischat_limited_gift(uuid) from public, anon;
revoke all on function public.unwear_kischat_limited_gift() from public, anon;

grant execute on function public.get_kischat_received_gifts(uuid, text) to authenticated;
grant execute on function public.delete_kischat_self_gift(uuid) to authenticated;
grant execute on function public.delete_kischat_received_gift(uuid) to authenticated;
grant execute on function public.get_kischat_profile_gift_status(uuid) to authenticated;
grant execute on function public.set_kischat_profile_gift_status(text, text) to authenticated;
grant execute on function public.clear_kischat_profile_gift_status() to authenticated;
grant execute on function public.wear_kischat_limited_gift(uuid) to authenticated;
grant execute on function public.unwear_kischat_limited_gift() to authenticated;
