-- KisChat Beta 12.1: покупка 3D-подарка из каталога себе (в свой профиль).
-- Работает поверх существующих таблиц каталога/кошелька/журнала KisCoins:
-- цена берётся из серверного каталога (get_kischat_gift_catalog / kischat_gift_catalog),
-- списание атомарное, повторный запрос с тем же request_id возвращает тот же
-- результат без второго списания.
-- Запустить один раз в Supabase SQL Editor (после 005, 006 и 007).

create table if not exists public.kischat_self_gifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  request_id text not null check (char_length(request_id) between 8 and 128),
  gift_id text not null check (char_length(gift_id) between 1 and 80),
  title text not null default '' check (char_length(title) <= 160),
  emoji text not null default '🎁' check (char_length(emoji) <= 32),
  model_path text not null default '' check (char_length(model_path) <= 240),
  price integer not null default 0 check (price >= 0),
  created_at timestamptz not null default now(),
  unique (user_id, request_id)
);

create index if not exists kischat_self_gifts_user_idx
  on public.kischat_self_gifts (user_id, created_at desc);

-- Прямого доступа к таблице нет: чтение и запись только через функции ниже.
alter table public.kischat_self_gifts enable row level security;
revoke all on public.kischat_self_gifts from public, anon, authenticated;

-- Покупка подарка себе. Цена и название читаются из серверного каталога
-- (get_kischat_gift_catalog), клиентские цена/название не принимаются.
create or replace function public.buy_kischat_gift_self(p_gift_id text, p_request_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_gift text := btrim(coalesce(p_gift_id, ''));
  v_req text := btrim(coalesce(p_request_id, ''));
  v_existing public.kischat_self_gifts%rowtype;
  v_item jsonb;
  v_title text;
  v_emoji text;
  v_model text;
  v_price integer;
  v_balance integer;
  v_row public.kischat_self_gifts%rowtype;
  v_ledger_id text;
  v_rpc_ok boolean;
  v_event text;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт, чтобы купить подарок.';
  end if;
  if v_gift = '' or char_length(v_gift) > 80 then
    raise exception 'Подарок не указан.';
  end if;
  if char_length(v_req) < 8 or char_length(v_req) > 128 then
    raise exception 'Некорректный идентификатор запроса покупки.';
  end if;

  -- Сериализует повторные/параллельные запросы одного пользователя с одним request_id.
  perform pg_advisory_xact_lock(hashtext('selfgift:' || v_uid::text || ':' || v_req));

  select * into v_existing
    from public.kischat_self_gifts
   where user_id = v_uid and request_id = v_req;
  if found then
    select balance into v_balance from public.kischat_wallets where user_id = v_uid;
    return jsonb_build_object(
      'id', v_existing.id,
      'gift_id', v_existing.gift_id,
      'title', v_existing.title,
      'emoji', v_existing.emoji,
      'model_path', v_existing.model_path,
      'price', v_existing.price,
      'balance', coalesce(v_balance, 0),
      'created_at', v_existing.created_at,
      'idempotent', true
    );
  end if;

  -- Каталог: сначала серверная функция (уважает её фильтры и формат), а если
  -- её тип результата/сигнатура не подходят — строка таблицы каталога.
  v_rpc_ok := false;
  begin
    select elem into v_item
      from jsonb_array_elements(public.get_kischat_gift_catalog()::jsonb) elem
     where elem->>'gift_id' = v_gift
     limit 1;
    v_rpc_ok := true;
  exception when others then
    v_rpc_ok := false;
  end;

  if not v_rpc_ok then
    begin
      select to_jsonb(t) into v_item
        from public.kischat_gift_catalog t
       where t.gift_id::text = v_gift
       limit 1;
    exception when others then
      v_item := null;
    end;
  end if;

  if v_item is null then
    raise exception 'Подарок не найден в каталоге.';
  end if;

  v_title := left(coalesce(v_item->>'title', 'Подарок'), 160);
  v_emoji := left(coalesce(v_item->>'emoji', '🎁'), 32);
  v_model := left(coalesce(v_item->>'model_path', ''), 240);
  v_price := greatest(coalesce(round(nullif(v_item->>'price', '')::numeric), 0), 0)::integer;

  insert into public.kischat_wallets (user_id, balance, updated_at)
  values (v_uid, 0, now())
  on conflict (user_id) do nothing;
  select balance into v_balance
    from public.kischat_wallets
   where user_id = v_uid
     for update;
  if coalesce(v_balance, 0) < v_price then
    raise exception 'Недостаточно KisCoins: нужно %, на балансе %.', v_price, coalesce(v_balance, 0);
  end if;

  update public.kischat_wallets
     set balance = balance - v_price,
         updated_at = now()
   where user_id = v_uid
   returning balance into v_balance;

  insert into public.kischat_self_gifts (user_id, request_id, gift_id, title, emoji, model_path, price)
  values (v_uid, v_req, v_gift, v_title, v_emoji, v_model, v_price)
  returning * into v_row;

  -- Журнал KisCoins: пробуем несколько допустимых event_type и два варианта
  -- колонок (с created_by и без), чтобы не упасть на чужих CHECK-констрейнтах.
  -- Списание с кошелька уже выполнено атомарно выше и не откатывается.
  v_ledger_id := null;
  foreach v_event in array array['gift_self_purchase', 'gift_purchase', 'gift'] loop
    exit when v_ledger_id is not null;
    begin
      insert into public.kischat_coin_ledger
        (user_id, amount_delta, event_type, description, created_by, created_at)
      values
        (v_uid, -v_price, v_event, 'Подарок себе: «' || v_title || '»', v_uid, now())
      returning id::text into v_ledger_id;
    exception when others then
      begin
        insert into public.kischat_coin_ledger
          (user_id, amount_delta, event_type, description, created_at)
        values
          (v_uid, -v_price, v_event, 'Подарок себе: «' || v_title || '»', now())
        returning id::text into v_ledger_id;
      exception when others then
        v_ledger_id := null;
      end;
    end;
  end loop;
  if v_ledger_id is null then
    raise warning 'buy_kischat_gift_self: ledger insert skipped for gift %', v_gift;
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'gift_id', v_row.gift_id,
    'title', v_row.title,
    'emoji', v_row.emoji,
    'model_path', v_row.model_path,
    'price', v_row.price,
    'balance', v_balance,
    'created_at', v_row.created_at,
    'idempotent', false
  );
end;
$$;

-- Подарки, купленные себе: для своего профиля (p_user_id не задан)
-- или для публичного профиля любого пользователя.
create or replace function public.get_kischat_self_gifts(p_user_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_target uuid := coalesce(p_user_id, v_uid);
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
      'id', s.id,
      'gift_id', s.gift_id,
      'gift_title', s.title,
      'gift_emoji', s.emoji,
      'model_path', s.model_path,
      'price', s.price,
      'created_at', s.created_at,
      'self_purchase', true
    )
    order by s.created_at desc
  ), '[]'::jsonb)
  into v_result
  from public.kischat_self_gifts s
  where s.user_id = v_target;

  return v_result;
end;
$$;

revoke all on function public.buy_kischat_gift_self(text, text) from public, anon;
revoke all on function public.get_kischat_self_gifts(uuid) from public, anon;

grant execute on function public.buy_kischat_gift_self(text, text) to authenticated;
grant execute on function public.get_kischat_self_gifts(uuid) to authenticated;
