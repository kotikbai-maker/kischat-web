-- KisChat Beta 9.1: промокоды KisCoins.
-- Владелец создаёт одноразовые ключи с суммой KisCoins, пользователи активируют их
-- в разделе Настройки → KisCoins. Запустить один раз в Supabase SQL Editor.

create table if not exists public.kischat_coin_keys (
  id uuid primary key default gen_random_uuid(),
  key_hash text not null unique,
  key_hint text not null default '',
  amount integer not null check (amount >= 1 and amount <= 1000000),
  created_by uuid,
  created_at timestamptz not null default now(),
  used_by uuid,
  used_by_username text,
  used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid
);

create index if not exists kischat_coin_keys_created_at_idx
  on public.kischat_coin_keys (created_at desc);

-- Прямого доступа к таблице нет: всё идёт через SECURITY DEFINER функции ниже.
alter table public.kischat_coin_keys enable row level security;
revoke all on public.kischat_coin_keys from public, anon, authenticated;

-- Владелец создаёт от 1 до 50 одноразовых ключей с одинаковой суммой.
-- Открытый текст ключа возвращается один раз; в базе хранится только хеш.
create or replace function public.create_kischat_coin_key(p_amount integer, p_count integer default 1)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer := coalesce(p_count, 1);
  v_keys jsonb := '[]'::jsonb;
  v_raw text;
  v_code text;
  v_hash text;
  v_hint text;
  v_id uuid;
  v_try integer;
  v_i integer;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'kotikbai@timophei.ru' then
    raise exception 'Создавать промокоды может только владелец KisChat.';
  end if;
  if p_amount is null or p_amount < 1 or p_amount > 1000000 then
    raise exception 'Укажи количество KisCoins от 1 до 1 000 000.';
  end if;
  if v_count < 1 or v_count > 50 then
    raise exception 'За один раз можно создать от 1 до 50 промокодов.';
  end if;

  for v_i in 1..v_count loop
    v_id := null;
    v_try := 0;
    while v_id is null and v_try < 12 loop
      v_try := v_try + 1;
      v_raw := replace(gen_random_uuid()::text, '-', '');
      v_code := 'KISCOIN-' || upper(substr(v_raw, 1, 4)) || '-' || upper(substr(v_raw, 5, 4)) || '-' || upper(substr(v_raw, 9, 4));
      v_hash := encode(sha256(convert_to(v_code, 'UTF8')), 'hex');
      v_hint := 'KISCOIN-••••-••••-' || right(v_code, 4);
      insert into public.kischat_coin_keys (key_hash, key_hint, amount, created_by)
      values (v_hash, v_hint, p_amount, v_uid)
      on conflict (key_hash) do nothing
      returning id into v_id;
    end loop;
    if v_id is null then
      raise exception 'Не удалось сгенерировать уникальный ключ. Попробуй ещё раз.';
    end if;
    v_keys := v_keys || jsonb_build_array(jsonb_build_object(
      'id', v_id,
      'key_code', v_code,
      'amount', p_amount,
      'hint', v_hint,
      'created_at', now()
    ));
  end loop;

  return jsonb_build_object('amount', p_amount, 'count', v_count, 'keys', v_keys);
end;
$$;

-- Пользователь активирует ключ: ключ становится использованным,
-- на кошелёк начисляются KisCoins, в историю пишется операция.
create or replace function public.activate_kischat_coin_key(p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_norm text := upper(regexp_replace(coalesce(p_key, ''), '[^A-Za-z0-9]', '', 'g'));
  v_code text;
  v_hash text;
  v_row public.kischat_coin_keys%rowtype;
  v_username text;
  v_balance bigint;
  v_ledger_id uuid;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт, чтобы активировать промокод.';
  end if;
  if v_norm !~ '^KISCOIN[0-9A-F]{12}$' then
    raise exception 'Ключ не найден. Проверь написание: формат KISCOIN-XXXX-XXXX-XXXX.';
  end if;
  v_code := 'KISCOIN-' || substr(v_norm, 8, 4) || '-' || substr(v_norm, 12, 4) || '-' || substr(v_norm, 16, 4);
  v_hash := encode(sha256(convert_to(v_code, 'UTF8')), 'hex');

  select * into v_row
    from public.kischat_coin_keys
   where key_hash = v_hash
     for update;
  if not found then
    raise exception 'Ключ не найден. Проверь написание.';
  end if;
  if v_row.revoked_at is not null then
    raise exception 'Этот промокод отозван.';
  end if;
  if v_row.used_at is not null or v_row.used_by is not null then
    raise exception 'Этот промокод уже использован.';
  end if;

  select coalesce(nullif(p.username, ''), nullif(p.display_name, ''), 'пользователь')
    into v_username
    from public.profiles p
   where p.id = v_uid;
  v_username := coalesce(v_username, 'пользователь');

  update public.kischat_coin_keys
     set used_by = v_uid,
         used_by_username = v_username,
         used_at = now()
   where id = v_row.id;

  -- Сначала UPDATE, затем INSERT: работает и без уникального индекса на user_id.
  update public.kischat_wallets
     set balance = balance + v_row.amount,
         updated_at = now()
   where user_id = v_uid
   returning balance into v_balance;
  if v_balance is null then
    begin
      insert into public.kischat_wallets (user_id, balance, updated_at)
      values (v_uid, v_row.amount, now())
      returning balance into v_balance;
    exception when unique_violation then
      update public.kischat_wallets
         set balance = balance + v_row.amount,
             updated_at = now()
       where user_id = v_uid
       returning balance into v_balance;
    end;
  end if;
  if v_balance is null then
    raise exception 'Не удалось обновить кошелёк. Попробуй ещё раз.';
  end if;

  -- Запись в историю не должна ломать начисление, если схема журнала отличается.
  v_ledger_id := null;
  begin
    insert into public.kischat_coin_ledger (user_id, amount_delta, event_type, description, created_by, created_at)
    values (v_uid, v_row.amount, 'promo_key', 'Промокод ' || v_code, v_row.created_by, now())
    returning id into v_ledger_id;
  exception when others then
    v_ledger_id := null;
    raise warning 'kischat_coin_keys: ledger insert skipped: %', sqlerrm;
  end;

  return jsonb_build_object(
    'key_code', v_code,
    'amount', v_row.amount,
    'balance', v_balance,
    'ledger_recorded', v_ledger_id is not null
  );
end;
$$;

-- Список последних 100 промокодов для панели владельца (полные ключи не хранятся).
create or replace function public.list_kischat_coin_keys()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_result jsonb;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'kotikbai@timophei.ru' then
    raise exception 'Список промокодов доступен только владельцу KisChat.';
  end if;

  select coalesce(jsonb_agg(row_obj order by created_at desc), '[]'::jsonb)
    into v_result
    from (
      select jsonb_build_object(
               'id', k.id,
               'hint', k.key_hint,
               'amount', k.amount,
               'created_at', k.created_at,
               'used_at', k.used_at,
               'used_by', k.used_by,
               'used_by_username', k.used_by_username,
               'revoked_at', k.revoked_at,
               'status', case
                 when k.revoked_at is not null then 'revoked'
                 when k.used_at is not null then 'used'
                 else 'active'
               end
             ) as row_obj,
             k.created_at
        from public.kischat_coin_keys k
       order by k.created_at desc
       limit 100
    ) s;

  return v_result;
end;
$$;

-- Отзыв неиспользованного промокода по id (кнопка в панели владельца).
create or replace function public.revoke_kischat_coin_key(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_row public.kischat_coin_keys%rowtype;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'kotikbai@timophei.ru' then
    raise exception 'Отзывать промокоды может только владелец KisChat.';
  end if;
  if p_id is null then
    raise exception 'Не указан промокод.';
  end if;

  select * into v_row from public.kischat_coin_keys where id = p_id for update;
  if not found then
    raise exception 'Промокод не найден.';
  end if;
  if v_row.used_at is not null then
    raise exception 'Промокод уже использован — отозвать его нельзя.';
  end if;
  if v_row.revoked_at is not null then
    return jsonb_build_object('id', p_id, 'revoked', true, 'revoked_at', v_row.revoked_at);
  end if;

  update public.kischat_coin_keys
     set revoked_at = now(),
         revoked_by = auth.uid()
   where id = p_id
   returning revoked_at into v_row.revoked_at;

  return jsonb_build_object('id', p_id, 'revoked', true, 'revoked_at', v_row.revoked_at);
end;
$$;

revoke all on function public.create_kischat_coin_key(integer, integer) from public, anon;
revoke all on function public.activate_kischat_coin_key(text) from public, anon;
revoke all on function public.list_kischat_coin_keys() from public, anon;
revoke all on function public.revoke_kischat_coin_key(uuid) from public, anon;

grant execute on function public.create_kischat_coin_key(integer, integer) to authenticated;
grant execute on function public.activate_kischat_coin_key(text) to authenticated;
grant execute on function public.list_kischat_coin_keys() to authenticated;
grant execute on function public.revoke_kischat_coin_key(uuid) to authenticated;
