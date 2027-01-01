-- KisChat Limited Gifts: лимитированные цифровые подарки с серийными номерами.
-- Коллекции, экземпляры, история владельцев, покупки за KisCoins (идемпотентные),
-- передачи, уведомления, журнал действий владельца.
-- Запустить один раз в Supabase SQL Editor (после 005 и 006).

/* ------------------------------------------------------------------ tables */

create table if not exists public.kischat_limited_collections (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 80),
  description text not null default '' check (char_length(description) <= 1000),
  image_url text not null default '' check (char_length(image_url) <= 2048),
  model_path text not null default '' check (char_length(model_path) <= 2048),
  rarity text not null check (rarity in ('common', 'rare', 'epic', 'legendary', 'mythic')),
  total_supply integer not null check (total_supply between 1 and 100000),
  issued_count integer not null default 0 check (issued_count >= 0),
  price integer not null default 0 check (price between 0 and 1000000),
  status text not null default 'draft' check (status in ('draft', 'active', 'ended')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  launched_at timestamptz,
  ended_at timestamptz,
  constraint kischat_limited_collections_issued_le_total check (issued_count <= total_supply)
);

-- Регистронезависимый ключ названия (Cyrillic + Latin), не зависит от локали БД.
create or replace function public.kischat_limited_title_key(p_title text)
returns text
language sql
immutable
as $$
  select lower(translate(
    btrim(coalesce(p_title, '')),
    'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ',
    'абвгдеёжзийклмнопрстуфхцчшщъыьэюя'
  ));
$$;

revoke all on function public.kischat_limited_title_key(text) from public, anon, authenticated;

drop index if exists public.kischat_limited_collections_title_uidx;
create unique index kischat_limited_collections_title_uidx
  on public.kischat_limited_collections (public.kischat_limited_title_key(title));

create index if not exists kischat_limited_collections_status_idx
  on public.kischat_limited_collections (status, created_at desc);

create table if not exists public.kischat_limited_gifts (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid not null references public.kischat_limited_collections(id) on delete restrict,
  serial_number integer not null check (serial_number >= 1),
  owner_id uuid not null,
  minted_at timestamptz not null default now(),
  acquired_at timestamptz not null default now(),
  acquired_price integer not null default 0 check (acquired_price >= 0),
  acquired_via text not null default 'purchase' check (acquired_via in ('purchase', 'transfer', 'admin_grant', 'marketplace')),
  unique (collection_id, serial_number)
);

create index if not exists kischat_limited_gifts_owner_idx
  on public.kischat_limited_gifts (owner_id, acquired_at desc);

create index if not exists kischat_limited_gifts_collection_idx
  on public.kischat_limited_gifts (collection_id, serial_number);

create table if not exists public.kischat_limited_transfers (
  id uuid primary key default gen_random_uuid(),
  gift_id uuid not null references public.kischat_limited_gifts(id) on delete cascade,
  collection_id uuid not null references public.kischat_limited_collections(id) on delete restrict,
  from_user_id uuid,
  to_user_id uuid not null,
  kind text not null check (kind in ('mint', 'transfer', 'admin_grant', 'marketplace')),
  price integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists kischat_limited_transfers_gift_idx
  on public.kischat_limited_transfers (gift_id, created_at);

create table if not exists public.kischat_limited_purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  collection_id uuid not null references public.kischat_limited_collections(id) on delete restrict,
  request_id text not null check (char_length(request_id) between 8 and 128),
  gift_id uuid not null references public.kischat_limited_gifts(id) on delete restrict,
  price integer not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, request_id)
);

create index if not exists kischat_limited_purchases_collection_idx
  on public.kischat_limited_purchases (collection_id, created_at desc);

create table if not exists public.kischat_limited_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  type text not null default 'gift_received',
  title text not null,
  body text not null default '',
  gift_id uuid,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create index if not exists kischat_limited_notifications_user_idx
  on public.kischat_limited_notifications (user_id, read_at, created_at);

-- Вторичный рынок: пользователи выставляют свои экземпляры за KisCoins.
create table if not exists public.kischat_limited_listings (
  id uuid primary key default gen_random_uuid(),
  gift_id uuid not null references public.kischat_limited_gifts(id) on delete cascade,
  seller_id uuid not null,
  price integer not null check (price between 1 and 1000000),
  status text not null default 'active' check (status in ('active', 'sold', 'cancelled')),
  buyer_id uuid,
  sale_price integer check (sale_price is null or sale_price between 1 and 1000000),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create unique index if not exists kischat_limited_listings_active_gift_uidx
  on public.kischat_limited_listings (gift_id) where status = 'active';

create index if not exists kischat_limited_listings_active_idx
  on public.kischat_limited_listings (status, created_at desc);

create index if not exists kischat_limited_listings_seller_idx
  on public.kischat_limited_listings (seller_id, created_at desc);

create table if not exists public.kischat_limited_market_sales (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.kischat_limited_listings(id) on delete restrict,
  gift_id uuid not null references public.kischat_limited_gifts(id) on delete restrict,
  buyer_id uuid not null,
  seller_id uuid not null,
  request_id text not null check (char_length(request_id) between 8 and 128),
  price integer not null check (price >= 1),
  created_at timestamptz not null default now(),
  unique (buyer_id, request_id)
);

create index if not exists kischat_limited_market_sales_buyer_idx
  on public.kischat_limited_market_sales (buyer_id, created_at desc);

create table if not exists public.kischat_limited_admin_log (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists kischat_limited_admin_log_created_idx
  on public.kischat_limited_admin_log (created_at desc);

/* Все таблицы закрыты: доступ только через SECURITY DEFINER функции ниже. */
alter table public.kischat_limited_collections enable row level security;
alter table public.kischat_limited_gifts enable row level security;
alter table public.kischat_limited_transfers enable row level security;
alter table public.kischat_limited_purchases enable row level security;
alter table public.kischat_limited_notifications enable row level security;
alter table public.kischat_limited_admin_log enable row level security;
alter table public.kischat_limited_listings enable row level security;
alter table public.kischat_limited_market_sales enable row level security;

revoke all on public.kischat_limited_collections from public, anon, authenticated;
revoke all on public.kischat_limited_gifts from public, anon, authenticated;
revoke all on public.kischat_limited_transfers from public, anon, authenticated;
revoke all on public.kischat_limited_purchases from public, anon, authenticated;
revoke all on public.kischat_limited_notifications from public, anon, authenticated;
revoke all on public.kischat_limited_admin_log from public, anon, authenticated;
revoke all on public.kischat_limited_listings from public, anon, authenticated;
revoke all on public.kischat_limited_market_sales from public, anon, authenticated;

-- Обновление CHECK-констрейнтов для повторного запуска поверх ранней версии 007.
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'kischat_limited_gifts_acquired_via_check') then
    execute 'alter table public.kischat_limited_gifts drop constraint kischat_limited_gifts_acquired_via_check';
  end if;
  execute 'alter table public.kischat_limited_gifts add constraint kischat_limited_gifts_acquired_via_check check (acquired_via in (''purchase'', ''transfer'', ''admin_grant'', ''marketplace''))';
  if exists (select 1 from pg_constraint where conname = 'kischat_limited_transfers_kind_check') then
    execute 'alter table public.kischat_limited_transfers drop constraint kischat_limited_transfers_kind_check';
  end if;
  execute 'alter table public.kischat_limited_transfers add constraint kischat_limited_transfers_kind_check check (kind in (''mint'', ''transfer'', ''admin_grant'', ''marketplace''))';
end $$;

/* ------------------------------------------------------------------ public RPCs */

-- Каталог запущенных и завершённых коллекций с остатками тиража.
create or replace function public.get_kischat_limited_catalog()
returns jsonb
language sql
stable
security definer
set search_path = public, auth
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'title', c.title,
      'description', c.description,
      'image_url', c.image_url,
      'model_path', c.model_path,
      'rarity', c.rarity,
      'total_supply', c.total_supply,
      'issued_count', c.issued_count,
      'remaining', c.total_supply - c.issued_count,
      'price', c.price,
      'status', c.status,
      'created_at', c.created_at,
      'launched_at', c.launched_at,
      'ended_at', c.ended_at,
      'can_buy', (c.status = 'active' and c.issued_count < c.total_supply),
      'owners_count', (
        select count(distinct g.owner_id)
          from public.kischat_limited_gifts g
         where g.collection_id = c.id
      )
    )
    order by
      (c.status = 'active') desc,
      case c.rarity
        when 'mythic' then 5
        when 'legendary' then 4
        when 'epic' then 3
        when 'rare' then 2
        else 1
      end desc,
      c.created_at desc
  ), '[]'::jsonb)
  from public.kischat_limited_collections c
  where c.status in ('active', 'ended');
$$;

-- Покупка экземпляра. Блокировка коллекции + кошелька, идемпотентность по
-- (user_id, request_id): повторный запрос возвращает тот же экземпляр без списания.
create or replace function public.buy_kischat_limited_gift(p_collection_id uuid, p_request_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_req text := btrim(coalesce(p_request_id, ''));
  v_existing public.kischat_limited_purchases%rowtype;
  v_existing_gift public.kischat_limited_gifts%rowtype;
  v_existing_col public.kischat_limited_collections%rowtype;
  v_col public.kischat_limited_collections%rowtype;
  v_gift public.kischat_limited_gifts%rowtype;
  v_balance integer;
  v_price integer;
  v_serial integer;
  v_ledger_id uuid;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт, чтобы купить подарок.';
  end if;
  if p_collection_id is null then
    raise exception 'Коллекция не указана.';
  end if;
  if char_length(v_req) < 8 or char_length(v_req) > 128 then
    raise exception 'Некорректный идентификатор запроса покупки.';
  end if;

  -- Сериализует повторные/параллельные запросы одного пользователя с одним request_id.
  perform pg_advisory_xact_lock(hashtext(v_uid::text || ':' || v_req));

  select * into v_existing
    from public.kischat_limited_purchases
   where user_id = v_uid and request_id = v_req;
  if found then
    select * into v_existing_gift from public.kischat_limited_gifts where id = v_existing.gift_id;
    select * into v_existing_col from public.kischat_limited_collections where id = v_existing_gift.collection_id;
    select balance into v_balance from public.kischat_wallets where user_id = v_uid;
    return jsonb_build_object(
      'gift_id', v_existing_gift.id,
      'collection_id', v_existing_col.id,
      'title', v_existing_col.title,
      'description', v_existing_col.description,
      'image_url', v_existing_col.image_url,
      'model_path', v_existing_col.model_path,
      'rarity', v_existing_col.rarity,
      'serial_number', v_existing_gift.serial_number,
      'serial_label', '#' || lpad(v_existing_gift.serial_number::text, 3, '0'),
      'total_supply', v_existing_col.total_supply,
      'price', v_existing.price,
      'balance', coalesce(v_balance, 0),
      'minted_at', v_existing_gift.minted_at,
      'acquired_at', v_existing_gift.acquired_at,
      'idempotent', true
    );
  end if;

  select * into v_col
    from public.kischat_limited_collections
   where id = p_collection_id
     for update;
  if not found then
    raise exception 'Коллекция не найдена.';
  end if;
  if v_col.status = 'draft' then
    raise exception 'Выпуск этой коллекции ещё не запущен.';
  end if;
  if v_col.status = 'ended' then
    raise exception 'Выпуск этой коллекции завершён.';
  end if;
  if v_col.issued_count >= v_col.total_supply then
    raise exception 'Тираж закончился — все экземпляры уже выпущены.';
  end if;

  v_price := greatest(coalesce(v_col.price, 0), 0);

  select balance into v_balance
    from public.kischat_wallets
   where user_id = v_uid
     for update;
  if not found then
    insert into public.kischat_wallets (user_id, balance, updated_at)
    values (v_uid, 0, now())
    on conflict (user_id) do nothing;
    select balance into v_balance
      from public.kischat_wallets
     where user_id = v_uid
       for update;
  end if;
  if coalesce(v_balance, 0) < v_price then
    raise exception 'Недостаточно KisCoins: нужно %, на балансе %.', v_price, coalesce(v_balance, 0);
  end if;

  update public.kischat_wallets
     set balance = balance - v_price,
         updated_at = now()
   where user_id = v_uid
   returning balance into v_balance;

  update public.kischat_limited_collections
     set issued_count = issued_count + 1,
         updated_at = now()
   where id = v_col.id
   returning issued_count into v_serial;

  insert into public.kischat_limited_gifts
    (collection_id, serial_number, owner_id, minted_at, acquired_at, acquired_price, acquired_via)
  values
    (v_col.id, v_serial, v_uid, now(), now(), v_price, 'purchase')
  returning * into v_gift;

  insert into public.kischat_limited_transfers
    (gift_id, collection_id, from_user_id, to_user_id, kind, price, created_at)
  values
    (v_gift.id, v_col.id, null, v_uid, 'mint', v_price, v_gift.minted_at);

  insert into public.kischat_limited_purchases
    (user_id, collection_id, request_id, gift_id, price)
  values
    (v_uid, v_col.id, v_req, v_gift.id, v_price);

  -- Зеркало в общий журнал KisCoins; если схема журнала отличается, покупка не ломается.
  v_ledger_id := null;
  begin
    insert into public.kischat_coin_ledger
      (user_id, amount_delta, event_type, description, created_by, created_at)
    values
      (v_uid, -v_price, 'limited_gift_purchase',
       'Лимитированный подарок «' || v_col.title || '» #' || lpad(v_serial::text, 3, '0'),
       v_uid, now())
    returning id into v_ledger_id;
  exception when others then
    begin
      insert into public.kischat_coin_ledger
        (user_id, amount_delta, event_type, description, created_at)
      values
        (v_uid, -v_price, 'gift_purchase',
         'Лимитированный подарок «' || v_col.title || '» #' || lpad(v_serial::text, 3, '0'),
         now())
      returning id into v_ledger_id;
    exception when others then
      v_ledger_id := null;
      raise warning 'buy_kischat_limited_gift: ledger insert skipped: %', sqlerrm;
    end;
  end;

  return jsonb_build_object(
    'gift_id', v_gift.id,
    'collection_id', v_col.id,
    'title', v_col.title,
    'description', v_col.description,
    'image_url', v_col.image_url,
    'model_path', v_col.model_path,
    'rarity', v_col.rarity,
    'serial_number', v_serial,
    'serial_label', '#' || lpad(v_serial::text, 3, '0'),
    'total_supply', v_col.total_supply,
    'price', v_price,
    'balance', v_balance,
    'minted_at', v_gift.minted_at,
    'acquired_at', v_gift.acquired_at,
    'idempotent', false
  );
end;
$$;

-- Подарки текущего пользователя.
create or replace function public.get_kischat_limited_my_gifts(p_sort text default 'date')
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', g.id,
      'collection_id', c.id,
      'title', c.title,
      'description', c.description,
      'image_url', c.image_url,
      'model_path', c.model_path,
      'rarity', c.rarity,
      'serial_number', g.serial_number,
      'serial_label', '#' || lpad(g.serial_number::text, 3, '0'),
      'total_supply', c.total_supply,
      'issued_count', c.issued_count,
      'collection_status', c.status,
      'price', c.price,
      'acquired_price', g.acquired_price,
      'minted_at', g.minted_at,
      'acquired_at', g.acquired_at,
      'acquired_via', g.acquired_via,
      'owner_id', g.owner_id,
      'listing_id', l.id,
      'listing_price', l.price
    )
    order by
      case when lower(coalesce(p_sort, 'date')) = 'rarity' then
        case c.rarity
          when 'mythic' then 5
          when 'legendary' then 4
          when 'epic' then 3
          when 'rare' then 2
          else 1
        end
      else 0 end desc,
      g.acquired_at desc,
      g.serial_number desc
  ), '[]'::jsonb)
  into v_result
  from public.kischat_limited_gifts g
  join public.kischat_limited_collections c on c.id = g.collection_id
  left join public.kischat_limited_listings l on l.gift_id = g.id and l.status = 'active'
  where g.owner_id = v_uid;

  return v_result;
end;
$$;

-- Карточка подарка: данные, владелец и полная история владельцев.
create or replace function public.get_kischat_limited_gift(p_gift_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_gift jsonb;
  v_owners jsonb;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;
  if p_gift_id is null then
    raise exception 'Подарок не указан.';
  end if;

  select jsonb_build_object(
    'id', g.id,
    'collection_id', g.collection_id,
    'title', c.title,
    'description', c.description,
    'image_url', c.image_url,
    'model_path', c.model_path,
    'rarity', c.rarity,
    'serial_number', g.serial_number,
    'serial_label', '#' || lpad(g.serial_number::text, 3, '0'),
    'total_supply', c.total_supply,
    'issued_count', c.issued_count,
    'collection_status', c.status,
    'price', c.price,
    'minted_at', g.minted_at,
    'acquired_at', g.acquired_at,
    'acquired_price', g.acquired_price,
    'acquired_via', g.acquired_via,
    'owner_id', g.owner_id,
    'owner_username', coalesce(p.username, ''),
    'owner_display_name', coalesce(p.display_name, ''),
    'is_owner', (g.owner_id = v_uid),
    'listing_id', l.id,
    'listing_price', l.price,
    'listing_seller_id', l.seller_id
  )
  into v_gift
  from public.kischat_limited_gifts g
  join public.kischat_limited_collections c on c.id = g.collection_id
  left join public.profiles p on p.id = g.owner_id
  left join public.kischat_limited_listings l on l.gift_id = g.id and l.status = 'active'
  where g.id = p_gift_id;

  if v_gift is null then
    raise exception 'Подарок не найден.';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', t.id,
      'kind', t.kind,
      'price', t.price,
      'created_at', t.created_at,
      'from_user_id', t.from_user_id,
      'from_username', coalesce(fp.username, ''),
      'from_display_name', coalesce(fp.display_name, ''),
      'to_user_id', t.to_user_id,
      'to_username', coalesce(tp.username, ''),
      'to_display_name', coalesce(tp.display_name, '')
    )
    order by t.created_at asc, t.id asc
  ), '[]'::jsonb)
  into v_owners
  from public.kischat_limited_transfers t
  left join public.profiles fp on fp.id = t.from_user_id
  left join public.profiles tp on tp.id = t.to_user_id
  where t.gift_id = p_gift_id;

  return jsonb_build_object('gift', v_gift, 'owners', v_owners);
end;
$$;

-- Передача подарка другому пользователю по нику (атомарно, только владелец).
create or replace function public.transfer_kischat_limited_gift(p_gift_id uuid, p_to_username text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_target text := lower(btrim(ltrim(coalesce(p_to_username, ''), '@')));
  v_recipient record;
  v_sender record;
  v_gift public.kischat_limited_gifts%rowtype;
  v_col public.kischat_limited_collections%rowtype;
  v_recipient_list record;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;
  if p_gift_id is null then
    raise exception 'Подарок не указан.';
  end if;
  if v_target = '' then
    raise exception 'Укажи ник получателя.';
  end if;

  select count(*)::int as n, min(id::text)::uuid as id
    into v_recipient_list
    from public.profiles
   where lower(username) = v_target;
  if v_recipient_list.n = 0 then
    raise exception 'Пользователь @% не найден.', v_target;
  end if;
  if v_recipient_list.n > 1 then
    raise exception 'Найдено несколько пользователей с ником @%. Уточни ник.', v_target;
  end if;

  select id, username, display_name into v_recipient
    from public.profiles
   where id = v_recipient_list.id;
  if v_recipient.id = v_uid then
    raise exception 'Нельзя отправить подарок самому себе.';
  end if;

  select * into v_gift
    from public.kischat_limited_gifts
   where id = p_gift_id
     for update;
  if not found then
    raise exception 'Подарок не найден.';
  end if;
  if v_gift.owner_id <> v_uid then
    raise exception 'Подарок уже передан или принадлежит другому пользователю.';
  end if;
  if exists (select 1 from public.kischat_limited_listings where gift_id = v_gift.id and status = 'active') then
    raise exception 'Подарок выставлен на продажу. Сначала сними его с маркетплейса.';
  end if;

  select * into v_col from public.kischat_limited_collections where id = v_gift.collection_id;
  select id, username, display_name into v_sender from public.profiles where id = v_uid;
  v_sender.username := coalesce(v_sender.username, 'пользователь');

  update public.kischat_limited_gifts
     set owner_id = v_recipient.id,
         acquired_at = now(),
         acquired_via = 'transfer',
         acquired_price = 0
   where id = v_gift.id
     and owner_id = v_uid
   returning * into v_gift;
  if not found then
    raise exception 'Подарок уже передан.';
  end if;

  insert into public.kischat_limited_transfers
    (gift_id, collection_id, from_user_id, to_user_id, kind, price, created_at)
  values
    (v_gift.id, v_gift.collection_id, v_uid, v_recipient.id, 'transfer', 0, v_gift.acquired_at);

  insert into public.kischat_limited_notifications
    (user_id, type, title, body, gift_id)
  values
    (v_recipient.id, 'gift_received', 'Вам подарен лимитированный подарок',
     '«' || v_col.title || '» ' || '#' || lpad(v_gift.serial_number::text, 3, '0') ||
     ' от @' || v_sender.username || ' (' || v_col.rarity || ')',
     v_gift.id);

  return jsonb_build_object(
    'gift_id', v_gift.id,
    'collection_id', v_col.id,
    'title', v_col.title,
    'rarity', v_col.rarity,
    'serial_number', v_gift.serial_number,
    'serial_label', '#' || lpad(v_gift.serial_number::text, 3, '0'),
    'total_supply', v_col.total_supply,
    'acquired_at', v_gift.acquired_at,
    'recipient_user_id', v_recipient.id,
    'recipient_username', v_recipient.username,
    'recipient_display_name', v_recipient.display_name
  );
end;
$$;

-- Непрочитанные уведомления о подарках.
create or replace function public.get_kischat_limited_notifications()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', n.id,
      'type', n.type,
      'title', n.title,
      'body', n.body,
      'gift_id', n.gift_id,
      'created_at', n.created_at
    )
    order by n.created_at asc
  ), '[]'::jsonb)
  into v_result
  from public.kischat_limited_notifications n
  where n.user_id = v_uid
    and n.read_at is null;

  return v_result;
end;
$$;

create or replace function public.mark_kischat_limited_notifications_read(p_ids uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer := 0;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;

  update public.kischat_limited_notifications
     set read_at = now()
   where user_id = v_uid
     and read_at is null
     and (p_ids is null or id = any(p_ids));
  get diagnostics v_count = row_count;

  return jsonb_build_object('marked', v_count);
end;
$$;

/* ------------------------------------------------------------------ marketplace RPCs */

-- Активные объявления вторичного рынка лимитированных подарков.
create or replace function public.get_kischat_limited_marketplace(p_sort text default 'new')
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_sort text := lower(btrim(coalesce(p_sort, 'new')));
  v_result jsonb;
begin
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'listing_id', l.id,
      'gift_id', g.id,
      'collection_id', c.id,
      'title', c.title,
      'description', c.description,
      'image_url', c.image_url,
      'model_path', c.model_path,
      'rarity', c.rarity,
      'serial_number', g.serial_number,
      'serial_label', '#' || lpad(g.serial_number::text, 3, '0'),
      'total_supply', c.total_supply,
      'price', l.price,
      'seller_id', l.seller_id,
      'seller_username', coalesce(p.username, ''),
      'seller_display_name', coalesce(p.display_name, ''),
      'is_mine', (l.seller_id = v_uid),
      'created_at', l.created_at,
      'acquired_at', g.acquired_at
    )
    order by
      case when v_sort = 'price_asc' then l.price end asc nulls last,
      case when v_sort = 'price_desc' then l.price end desc nulls last,
      case when v_sort = 'rarity' then
        case c.rarity when 'mythic' then 5 when 'legendary' then 4 when 'epic' then 3 when 'rare' then 2 else 1 end
      end desc nulls last,
      l.created_at desc, l.id desc
  ), '[]'::jsonb)
  into v_result
  from public.kischat_limited_listings l
  join public.kischat_limited_gifts g on g.id = l.gift_id
  join public.kischat_limited_collections c on c.id = g.collection_id
  left join public.profiles p on p.id = l.seller_id
  where l.status = 'active'
    and g.owner_id = l.seller_id;

  return v_result;
end;
$$;

-- Выставить свой подарок на продажу.
create or replace function public.create_kischat_limited_listing(p_gift_id uuid, p_price integer)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_gift public.kischat_limited_gifts%rowtype;
  v_row public.kischat_limited_listings%rowtype;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;
  if p_gift_id is null then
    raise exception 'Подарок не указан.';
  end if;
  if p_price is null or p_price < 1 or p_price > 1000000 then
    raise exception 'Цена на маркетплейсе должна быть от 1 до 1 000 000 KisCoins.';
  end if;

  select * into v_gift
    from public.kischat_limited_gifts
   where id = p_gift_id
     for update;
  if not found then
    raise exception 'Подарок не найден.';
  end if;
  if v_gift.owner_id <> v_uid then
    raise exception 'Выставить на продажу можно только собственный подарок.';
  end if;
  if exists (select 1 from public.kischat_limited_listings where gift_id = p_gift_id and status = 'active') then
    raise exception 'Этот подарок уже выставлен на продажу.';
  end if;

  insert into public.kischat_limited_listings (gift_id, seller_id, price, status)
  values (p_gift_id, v_uid, p_price, 'active')
  returning * into v_row;

  return jsonb_build_object(
    'listing_id', v_row.id,
    'gift_id', v_row.gift_id,
    'price', v_row.price,
    'status', v_row.status,
    'created_at', v_row.created_at
  );
end;
$$;

-- Снять своё объявление с продажи.
create or replace function public.cancel_kischat_limited_listing(p_listing_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.kischat_limited_listings%rowtype;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;
  if p_listing_id is null then
    raise exception 'Объявление не указано.';
  end if;

  select * into v_row
    from public.kischat_limited_listings
   where id = p_listing_id
     for update;
  if not found then
    raise exception 'Объявление не найдено.';
  end if;
  if v_row.seller_id <> v_uid then
    raise exception 'Снять объявление может только продавец.';
  end if;
  if v_row.status <> 'active' then
    raise exception 'Объявление уже неактивно.';
  end if;

  update public.kischat_limited_listings
     set status = 'cancelled',
         closed_at = now()
   where id = v_row.id
   returning * into v_row;

  return jsonb_build_object('listing_id', v_row.id, 'status', v_row.status, 'closed_at', v_row.closed_at, 'idempotent', false);
end;
$$;

-- Покупка подарка с маркетплейса: атомарно, идемпотентно по (buyer, request_id).
create or replace function public.buy_kischat_limited_listing(p_listing_id uuid, p_request_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_req text := btrim(coalesce(p_request_id, ''));
  v_sale public.kischat_limited_market_sales%rowtype;
  v_existing_gift public.kischat_limited_gifts%rowtype;
  v_existing_col public.kischat_limited_collections%rowtype;
  v_listing public.kischat_limited_listings%rowtype;
  v_gift public.kischat_limited_gifts%rowtype;
  v_col public.kischat_limited_collections%rowtype;
  v_buyer_balance integer;
  v_price integer;
  v_seller_username text;
  v_buyer_username text;
  v_sale_id uuid;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт, чтобы купить подарок.';
  end if;
  if p_listing_id is null then
    raise exception 'Объявление не указано.';
  end if;
  if char_length(v_req) < 8 or char_length(v_req) > 128 then
    raise exception 'Некорректный идентификатор запроса покупки.';
  end if;

  perform pg_advisory_xact_lock(hashtext('market:' || v_uid::text || ':' || v_req));

  select * into v_sale
    from public.kischat_limited_market_sales
   where buyer_id = v_uid and request_id = v_req;
  if found then
    select * into v_listing from public.kischat_limited_listings where id = v_sale.listing_id;
    select * into v_existing_gift from public.kischat_limited_gifts where id = v_sale.gift_id;
    select * into v_existing_col from public.kischat_limited_collections where id = v_existing_gift.collection_id;
    select balance into v_buyer_balance from public.kischat_wallets where user_id = v_uid;
    select coalesce(username, '') into v_seller_username from public.profiles where id = v_sale.seller_id;
    return jsonb_build_object(
      'sale_id', v_sale.id,
      'listing_id', v_sale.listing_id,
      'gift_id', v_sale.gift_id,
      'collection_id', v_existing_col.id,
      'title', v_existing_col.title,
      'description', v_existing_col.description,
      'image_url', v_existing_col.image_url,
      'model_path', v_existing_col.model_path,
      'rarity', v_existing_col.rarity,
      'serial_number', v_existing_gift.serial_number,
      'serial_label', '#' || lpad(v_existing_gift.serial_number::text, 3, '0'),
      'total_supply', v_existing_col.total_supply,
      'price', v_sale.price,
      'balance', coalesce(v_buyer_balance, 0),
      'seller_username', coalesce(v_seller_username, ''),
      'minted_at', v_existing_gift.minted_at,
      'acquired_at', v_existing_gift.acquired_at,
      'idempotent', true
    );
  end if;

  select * into v_listing
    from public.kischat_limited_listings
   where id = p_listing_id
     for update;
  if not found then
    raise exception 'Объявление не найдено.';
  end if;
  if v_listing.status <> 'active' then
    raise exception 'Объявление уже неактивно — подарок продан или снят с продажи.';
  end if;
  if v_listing.seller_id = v_uid then
    raise exception 'Нельзя купить собственный подарок.';
  end if;

  select * into v_gift
    from public.kischat_limited_gifts
   where id = v_listing.gift_id
     for update;
  if not found then
    raise exception 'Подарок не найден.';
  end if;
  if v_gift.owner_id <> v_listing.seller_id then
    raise exception 'Подарок больше не принадлежит продавцу.';
  end if;

  v_price := v_listing.price;

  -- Гарантируем кошельки и блокируем оба в детерминированном порядке.
  insert into public.kischat_wallets (user_id, balance, updated_at)
  values (v_uid, 0, now()), (v_listing.seller_id, 0, now())
  on conflict (user_id) do nothing;
  perform 1 from public.kischat_wallets
   where user_id in (v_uid, v_listing.seller_id)
   order by user_id
   for update;

  select balance into v_buyer_balance from public.kischat_wallets where user_id = v_uid;
  if coalesce(v_buyer_balance, 0) < v_price then
    raise exception 'Недостаточно KisCoins: нужно %, на балансе %.', v_price, coalesce(v_buyer_balance, 0);
  end if;

  update public.kischat_wallets
     set balance = balance - v_price, updated_at = now()
   where user_id = v_uid
   returning balance into v_buyer_balance;

  update public.kischat_wallets
     set balance = balance + v_price, updated_at = now()
   where user_id = v_listing.seller_id;

  update public.kischat_limited_listings
     set status = 'sold',
         buyer_id = v_uid,
         sale_price = v_price,
         closed_at = now()
   where id = v_listing.id
   returning * into v_listing;

  update public.kischat_limited_gifts
     set owner_id = v_uid,
         acquired_at = now(),
         acquired_via = 'marketplace',
         acquired_price = v_price
   where id = v_gift.id
     and owner_id = v_listing.seller_id
   returning * into v_gift;
  if not found then
    raise exception 'Подарок уже передан другому владельцу.';
  end if;

  select * into v_col from public.kischat_limited_collections where id = v_gift.collection_id;

  insert into public.kischat_limited_transfers
    (gift_id, collection_id, from_user_id, to_user_id, kind, price, created_at)
  values
    (v_gift.id, v_gift.collection_id, v_listing.seller_id, v_uid, 'marketplace', v_price, now());

  insert into public.kischat_limited_market_sales
    (listing_id, gift_id, buyer_id, seller_id, request_id, price)
  values
    (v_listing.id, v_gift.id, v_uid, v_listing.seller_id, v_req, v_price)
  returning id into v_sale_id;

  begin
    insert into public.kischat_coin_ledger (user_id, amount_delta, event_type, description, created_by, created_at)
    values (v_uid, -v_price, 'limited_gift_market_purchase',
            'Покупка на маркетплейсе: «' || v_col.title || '» #' || lpad(v_gift.serial_number::text, 3, '0'), v_uid, now());
  exception when others then
    begin
      insert into public.kischat_coin_ledger (user_id, amount_delta, event_type, description, created_at)
      values (v_uid, -v_price, 'limited_gift_market_purchase',
              'Покупка на маркетплейсе: «' || v_col.title || '» #' || lpad(v_gift.serial_number::text, 3, '0'), now());
    exception when others then
      raise warning 'buy_kischat_limited_listing: buyer ledger skipped: %', sqlerrm;
    end;
  end;
  begin
    insert into public.kischat_coin_ledger (user_id, amount_delta, event_type, description, created_by, created_at)
    values (v_listing.seller_id, v_price, 'limited_gift_market_sale',
            'Продажа на маркетплейсе: «' || v_col.title || '» #' || lpad(v_gift.serial_number::text, 3, '0'), v_uid, now());
  exception when others then
    begin
      insert into public.kischat_coin_ledger (user_id, amount_delta, event_type, description, created_at)
      values (v_listing.seller_id, v_price, 'limited_gift_market_sale',
              'Продажа на маркетплейсе: «' || v_col.title || '» #' || lpad(v_gift.serial_number::text, 3, '0'), now());
    exception when others then
      raise warning 'buy_kischat_limited_listing: seller ledger skipped: %', sqlerrm;
    end;
  end;

  select coalesce(username, '') into v_seller_username from public.profiles where id = v_listing.seller_id;
  select coalesce(username, '') into v_buyer_username from public.profiles where id = v_uid;

  insert into public.kischat_limited_notifications (user_id, type, title, body, gift_id)
  values
    (v_uid, 'gift_received', 'Вы купили лимитированный подарок',
     '«' || v_col.title || '» #' || lpad(v_gift.serial_number::text, 3, '0') || ' за ' || v_price::text || ' KisCoins у @' || coalesce(v_seller_username, 'продавца'),
     v_gift.id),
    (v_listing.seller_id, 'gift_sold', 'Ваш лимитированный подарок продан',
     '«' || v_col.title || '» #' || lpad(v_gift.serial_number::text, 3, '0') || ' продан за ' || v_price::text || ' KisCoins пользователю @' || coalesce(v_buyer_username, 'покупателю'),
     v_gift.id);

  return jsonb_build_object(
    'sale_id', v_sale_id,
    'listing_id', v_listing.id,
    'gift_id', v_gift.id,
    'collection_id', v_col.id,
    'title', v_col.title,
    'description', v_col.description,
    'image_url', v_col.image_url,
    'model_path', v_col.model_path,
    'rarity', v_col.rarity,
    'serial_number', v_gift.serial_number,
    'serial_label', '#' || lpad(v_gift.serial_number::text, 3, '0'),
    'total_supply', v_col.total_supply,
    'price', v_price,
    'balance', v_buyer_balance,
    'seller_username', coalesce(v_seller_username, ''),
    'minted_at', v_gift.minted_at,
    'acquired_at', v_gift.acquired_at,
    'idempotent', false
  );
end;
$$;

/* ------------------------------------------------------------------ admin RPCs */

create or replace function public.admin_create_kischat_limited_collection(
  p_title text,
  p_description text,
  p_image_url text,
  p_model_path text,
  p_rarity text,
  p_total_supply integer,
  p_price integer,
  p_status text default 'draft'
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_desc text := btrim(coalesce(p_description, ''));
  v_image text := btrim(coalesce(p_image_url, ''));
  v_model text := btrim(coalesce(p_model_path, ''));
  v_rarity text := lower(btrim(coalesce(p_rarity, '')));
  v_status text := lower(btrim(coalesce(p_status, 'draft')));
  v_id uuid;
  v_row public.kischat_limited_collections%rowtype;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'kotikbai@timophei.ru' then
    raise exception 'Создавать лимитированные коллекции может только владелец KisChat.';
  end if;
  if char_length(v_title) < 1 or char_length(v_title) > 80 then
    raise exception 'Название коллекции должно быть от 1 до 80 символов.';
  end if;
  if char_length(v_desc) > 1000 then
    raise exception 'Описание слишком длинное — максимум 1000 символов.';
  end if;
  if v_rarity not in ('common', 'rare', 'epic', 'legendary', 'mythic') then
    raise exception 'Редкость должна быть одной из: common, rare, epic, legendary, mythic.';
  end if;
  if p_total_supply is null or p_total_supply < 1 or p_total_supply > 100000 then
    raise exception 'Тираж должен быть от 1 до 100 000 экземпляров.';
  end if;
  if p_price is null or p_price < 0 or p_price > 1000000 then
    raise exception 'Цена должна быть от 0 до 1 000 000 KisCoins.';
  end if;
  if v_status not in ('draft', 'active') then
    raise exception 'Новая коллекция может быть только черновиком или запущенной.';
  end if;
  if char_length(v_image) > 2048 or char_length(v_model) > 2048 then
    raise exception 'Ссылка на изображение или 3D-модель слишком длинная.';
  end if;
  if v_image <> '' and v_image !~* '^(https?://\S+|\.{0,2}/[^\s]+)$' then
    raise exception 'Ссылка на изображение должна начинаться с http(s):// или быть относительным путём.';
  end if;
  if v_model <> '' and v_model !~* '^(https?://\S+|\.{0,2}/[^\s]+)$' then
    raise exception 'Ссылка на 3D-модель должна начинаться с http(s):// или быть относительным путём.';
  end if;

  begin
    insert into public.kischat_limited_collections
      (title, description, image_url, model_path, rarity, total_supply, price, status, created_by, launched_at)
    values
      (v_title, v_desc, v_image, v_model, v_rarity, p_total_supply, p_price, v_status, v_uid,
       case when v_status = 'active' then now() else null end)
    returning * into v_row;
  exception when unique_violation then
    raise exception 'Коллекция с названием «%» уже существует.', v_title;
  end;

  insert into public.kischat_limited_admin_log (admin_id, action, details)
  values (v_uid, 'create_collection', jsonb_build_object(
    'collection_id', v_row.id, 'title', v_row.title, 'rarity', v_row.rarity,
    'total_supply', v_row.total_supply, 'price', v_row.price, 'status', v_row.status
  ));

  return jsonb_build_object(
    'id', v_row.id, 'title', v_row.title, 'rarity', v_row.rarity,
    'total_supply', v_row.total_supply, 'price', v_row.price, 'status', v_row.status,
    'created_at', v_row.created_at
  );
end;
$$;

-- Настройка существующей коллекции (черновик Santa и любые другие).
-- Тираж нельзя уменьшить ниже уже выпущенного количества.
create or replace function public.admin_update_kischat_limited_collection(
  p_id uuid,
  p_title text,
  p_description text,
  p_image_url text,
  p_model_path text,
  p_rarity text,
  p_total_supply integer,
  p_price integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_desc text := btrim(coalesce(p_description, ''));
  v_image text := btrim(coalesce(p_image_url, ''));
  v_model text := btrim(coalesce(p_model_path, ''));
  v_rarity text := lower(btrim(coalesce(p_rarity, '')));
  v_row public.kischat_limited_collections%rowtype;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'kotikbai@timophei.ru' then
    raise exception 'Настраивать лимитированные коллекции может только владелец KisChat.';
  end if;
  if p_id is null then
    raise exception 'Коллекция не указана.';
  end if;
  if char_length(v_title) < 1 or char_length(v_title) > 80 then
    raise exception 'Название коллекции должно быть от 1 до 80 символов.';
  end if;
  if char_length(v_desc) > 1000 then
    raise exception 'Описание слишком длинное — максимум 1000 символов.';
  end if;
  if v_rarity not in ('common', 'rare', 'epic', 'legendary', 'mythic') then
    raise exception 'Редкость должна быть одной из: common, rare, epic, legendary, mythic.';
  end if;
  if p_total_supply is null or p_total_supply < 1 or p_total_supply > 100000 then
    raise exception 'Тираж должен быть от 1 до 100 000 экземпляров.';
  end if;
  if p_price is null or p_price < 0 or p_price > 1000000 then
    raise exception 'Цена должна быть от 0 до 1 000 000 KisCoins.';
  end if;
  if char_length(v_image) > 2048 or char_length(v_model) > 2048 then
    raise exception 'Ссылка на изображение или 3D-модель слишком длинная.';
  end if;
  if v_image <> '' and v_image !~* '^(https?://\S+|\.{0,2}/[^\s]+)$' then
    raise exception 'Ссылка на изображение должна начинаться с http(s):// или быть относительным путём.';
  end if;
  if v_model <> '' and v_model !~* '^(https?://\S+|\.{0,2}/[^\s]+)$' then
    raise exception 'Ссылка на 3D-модель должна начинаться с http(s):// или быть относительным путём.';
  end if;

  select * into v_row
    from public.kischat_limited_collections
   where id = p_id
     for update;
  if not found then
    raise exception 'Коллекция не найдена.';
  end if;
  if p_total_supply < v_row.issued_count then
    raise exception 'Тираж (%) не может быть меньше уже выпущенного количества (%).', p_total_supply, v_row.issued_count;
  end if;
  if exists (
    select 1 from public.kischat_limited_collections
     where id <> v_row.id
       and public.kischat_limited_title_key(title) = public.kischat_limited_title_key(v_title)
  ) then
    raise exception 'Коллекция с названием «%» уже существует.', v_title;
  end if;

  update public.kischat_limited_collections
     set title = v_title,
         description = v_desc,
         image_url = v_image,
         model_path = v_model,
         rarity = v_rarity,
         total_supply = p_total_supply,
         price = p_price,
         updated_at = now()
   where id = v_row.id
   returning * into v_row;

  insert into public.kischat_limited_admin_log (admin_id, action, details)
  values (v_uid, 'update_collection', jsonb_build_object(
    'collection_id', v_row.id, 'title', v_row.title, 'rarity', v_row.rarity,
    'total_supply', v_row.total_supply, 'price', v_row.price, 'status', v_row.status
  ));

  return jsonb_build_object(
    'id', v_row.id, 'title', v_row.title, 'description', v_row.description,
    'image_url', v_row.image_url, 'model_path', v_row.model_path,
    'rarity', v_row.rarity, 'total_supply', v_row.total_supply,
    'issued_count', v_row.issued_count, 'price', v_row.price,
    'status', v_row.status, 'updated_at', v_row.updated_at
  );
end;
$$;

create or replace function public.admin_start_kischat_limited_collection(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.kischat_limited_collections%rowtype;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'kotikbai@timophei.ru' then
    raise exception 'Запускать выпуск может только владелец KisChat.';
  end if;
  select * into v_row from public.kischat_limited_collections where id = p_id for update;
  if not found then
    raise exception 'Коллекция не найдена.';
  end if;
  if v_row.status = 'active' then
    return jsonb_build_object('id', v_row.id, 'status', v_row.status, 'launched_at', v_row.launched_at, 'idempotent', true);
  end if;
  if v_row.status = 'ended' then
    raise exception 'Выпуск уже завершён — повторно запустить его нельзя.';
  end if;

  update public.kischat_limited_collections
     set status = 'active',
         launched_at = coalesce(launched_at, now()),
         updated_at = now()
   where id = p_id
   returning * into v_row;

  insert into public.kischat_limited_admin_log (admin_id, action, details)
  values (v_uid, 'start_collection', jsonb_build_object('collection_id', v_row.id, 'title', v_row.title));

  return jsonb_build_object('id', v_row.id, 'status', v_row.status, 'launched_at', v_row.launched_at, 'idempotent', false);
end;
$$;

create or replace function public.admin_end_kischat_limited_collection(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.kischat_limited_collections%rowtype;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'kotikbai@timophei.ru' then
    raise exception 'Завершать выпуск может только владелец KisChat.';
  end if;
  select * into v_row from public.kischat_limited_collections where id = p_id for update;
  if not found then
    raise exception 'Коллекция не найдена.';
  end if;
  if v_row.status = 'ended' then
    return jsonb_build_object('id', v_row.id, 'status', v_row.status, 'ended_at', v_row.ended_at, 'idempotent', true);
  end if;
  if v_row.status = 'draft' then
    raise exception 'Выпуск ещё не запущен — завершать нечего.';
  end if;

  update public.kischat_limited_collections
     set status = 'ended',
         ended_at = now(),
         updated_at = now()
   where id = p_id
   returning * into v_row;

  insert into public.kischat_limited_admin_log (admin_id, action, details)
  values (v_uid, 'end_collection', jsonb_build_object(
    'collection_id', v_row.id, 'title', v_row.title,
    'issued_count', v_row.issued_count, 'total_supply', v_row.total_supply
  ));

  return jsonb_build_object('id', v_row.id, 'status', v_row.status, 'ended_at', v_row.ended_at, 'idempotent', false);
end;
$$;

-- Бесплатная выдача экземпляра владельцем (только из запущенной коллекции, с учётом тиража).
create or replace function public.admin_grant_kischat_limited_gift(p_collection_id uuid, p_username text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_target text := lower(btrim(ltrim(coalesce(p_username, ''), '@')));
  v_recipient record;
  v_lookup record;
  v_col public.kischat_limited_collections%rowtype;
  v_gift public.kischat_limited_gifts%rowtype;
  v_serial integer;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'kotikbai@timophei.ru' then
    raise exception 'Выдавать лимитированные подарки может только владелец KisChat.';
  end if;
  if v_target = '' then
    raise exception 'Укажи ник получателя.';
  end if;
  select count(*)::int as n, min(id::text)::uuid as id
    into v_lookup
    from public.profiles
   where lower(username) = v_target;
  if v_lookup.n = 0 then
    raise exception 'Пользователь @% не найден.', v_target;
  end if;
  if v_lookup.n > 1 then
    raise exception 'Найдено несколько пользователей с ником @%. Уточни ник.', v_target;
  end if;
  select id, username, display_name into v_recipient from public.profiles where id = v_lookup.id;

  select * into v_col from public.kischat_limited_collections where id = p_collection_id for update;
  if not found then
    raise exception 'Коллекция не найдена.';
  end if;
  if v_col.status = 'draft' then
    raise exception 'Сначала запусти выпуск коллекции.';
  end if;
  if v_col.status = 'ended' then
    raise exception 'Выпуск этой коллекции завершён.';
  end if;
  if v_col.issued_count >= v_col.total_supply then
    raise exception 'Тираж закончился — свободных экземпляров нет.';
  end if;

  update public.kischat_limited_collections
     set issued_count = issued_count + 1,
         updated_at = now()
   where id = v_col.id
   returning issued_count into v_serial;

  insert into public.kischat_limited_gifts
    (collection_id, serial_number, owner_id, minted_at, acquired_at, acquired_price, acquired_via)
  values
    (v_col.id, v_serial, v_recipient.id, now(), now(), 0, 'admin_grant')
  returning * into v_gift;

  insert into public.kischat_limited_transfers
    (gift_id, collection_id, from_user_id, to_user_id, kind, price, created_at)
  values
    (v_gift.id, v_col.id, null, v_recipient.id, 'admin_grant', 0, v_gift.minted_at);

  insert into public.kischat_limited_notifications
    (user_id, type, title, body, gift_id)
  values
    (v_recipient.id, 'gift_received', 'Вам подарен лимитированный подарок',
     '«' || v_col.title || '» #' || lpad(v_serial::text, 3, '0') || ' от владельца KisChat',
     v_gift.id);

  insert into public.kischat_limited_admin_log (admin_id, action, details)
  values (v_uid, 'grant_gift', jsonb_build_object(
    'collection_id', v_col.id, 'title', v_col.title,
    'serial_number', v_serial, 'recipient_username', v_recipient.username,
    'recipient_user_id', v_recipient.id
  ));

  return jsonb_build_object(
    'gift_id', v_gift.id, 'collection_id', v_col.id, 'title', v_col.title,
    'rarity', v_col.rarity, 'serial_number', v_serial,
    'serial_label', '#' || lpad(v_serial::text, 3, '0'),
    'total_supply', v_col.total_supply,
    'recipient_username', v_recipient.username
  );
end;
$$;

-- Статистика продаж, владельцы и журнал действий владельца.
create or replace function public.admin_get_kischat_limited_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_cols jsonb;
  v_logs jsonb;
  v_summary jsonb;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'kotikbai@timophei.ru' then
    raise exception 'Статистика лимитированных подарков доступна только владельцу KisChat.';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'title', c.title,
      'description', c.description,
      'image_url', c.image_url,
      'model_path', c.model_path,
      'rarity', c.rarity,
      'total_supply', c.total_supply,
      'issued_count', c.issued_count,
      'remaining', c.total_supply - c.issued_count,
      'price', c.price,
      'status', c.status,
      'created_at', c.created_at,
      'launched_at', c.launched_at,
      'ended_at', c.ended_at,
      'revenue', coalesce((
        select sum(p.price) from public.kischat_limited_purchases p where p.collection_id = c.id
      ), 0),
      'owners_count', coalesce((
        select count(distinct g.owner_id) from public.kischat_limited_gifts g where g.collection_id = c.id
      ), 0),
      'owners', coalesce((
        select jsonb_agg(o order by o->>'acquired_at' desc)
        from (
          select jsonb_build_object(
            'gift_id', g.id,
            'serial_number', g.serial_number,
            'serial_label', '#' || lpad(g.serial_number::text, 3, '0'),
            'username', coalesce(pr.username, ''),
            'display_name', coalesce(pr.display_name, ''),
            'acquired_at', g.acquired_at,
            'acquired_via', g.acquired_via,
            'acquired_price', g.acquired_price
          ) as o
          from public.kischat_limited_gifts g
          left join public.profiles pr on pr.id = g.owner_id
          where g.collection_id = c.id
          order by g.acquired_at desc
          limit 50
        ) recent
      ), '[]'::jsonb)
    )
    order by c.created_at desc
  ), '[]'::jsonb)
  into v_cols
  from public.kischat_limited_collections c;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', l.id,
      'admin_id', l.admin_id,
      'action', l.action,
      'details', l.details,
      'created_at', l.created_at
    )
    order by l.created_at desc
  ), '[]'::jsonb)
  into v_logs
  from (
    select * from public.kischat_limited_admin_log order by created_at desc limit 50
  ) l;

  select jsonb_build_object(
    'collections_total', (select count(*) from public.kischat_limited_collections),
    'collections_active', (select count(*) from public.kischat_limited_collections where status = 'active'),
    'gifts_issued', (select count(*) from public.kischat_limited_gifts),
    'gross_revenue', coalesce((select sum(price) from public.kischat_limited_purchases), 0)
  ) into v_summary;

  return jsonb_build_object('collections', v_cols, 'logs', v_logs, 'summary', v_summary);
end;
$$;

/* ------------------------------------------------------------------ seed: Santa */
-- Стартовая коллекция «Santa» (Дед Мороз). Создаётся черновиком и НЕ выставляется
-- на продажу: владелец сам настраивает цену, тираж, редкость и запускает выпуск в админке.
insert into public.kischat_limited_collections
  (title, description, image_url, model_path, rarity, total_supply, price, status, created_by)
select
  'Santa',
  'Дед Мороз — праздничный лимитированный подарок KisChat с уникальным серийным номером.',
  '',
  './gifts/santa.glb',
  'legendary',
  100,
  1000,
  'draft',
  (select u.id from auth.users u where lower(coalesce(u.email, '')) = 'kotikbai@timophei.ru' limit 1)
where not exists (
  select 1 from public.kischat_limited_collections c
   where public.kischat_limited_title_key(c.title) = public.kischat_limited_title_key('Santa')
);

/* ------------------------------------------------------------------ storage bucket */
-- Публичный бакет для изображений и GLB-моделей лимитированных подарков.
-- Загружать может только владелец KisChat; читать — все (public URL).
do $$
begin
  if to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values (
      'kischat-limited-gifts',
      'kischat-limited-gifts',
      true,
      10485760,
      array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'model/gltf-binary']
    )
    on conflict (id) do update
      set public = true,
          file_size_limit = excluded.file_size_limit,
          allowed_mime_types = excluded.allowed_mime_types;

    execute 'drop policy if exists "kischat_limited_gifts_public_read" on storage.objects';
    execute 'create policy "kischat_limited_gifts_public_read" on storage.objects for select using (bucket_id = ''kischat-limited-gifts'')';

    execute 'drop policy if exists "kischat_limited_gifts_owner_insert" on storage.objects';
    execute 'create policy "kischat_limited_gifts_owner_insert" on storage.objects for insert to authenticated with check (bucket_id = ''kischat-limited-gifts'' and lower(coalesce(auth.jwt() ->> ''email'', '''')) = ''kotikbai@timophei.ru'')';

    execute 'drop policy if exists "kischat_limited_gifts_owner_update" on storage.objects';
    execute 'create policy "kischat_limited_gifts_owner_update" on storage.objects for update to authenticated using (bucket_id = ''kischat-limited-gifts'' and lower(coalesce(auth.jwt() ->> ''email'', '''')) = ''kotikbai@timophei.ru'') with check (bucket_id = ''kischat-limited-gifts'' and lower(coalesce(auth.jwt() ->> ''email'', '''')) = ''kotikbai@timophei.ru'')';

    execute 'drop policy if exists "kischat_limited_gifts_owner_delete" on storage.objects';
    execute 'create policy "kischat_limited_gifts_owner_delete" on storage.objects for delete to authenticated using (bucket_id = ''kischat-limited-gifts'' and lower(coalesce(auth.jwt() ->> ''email'', '''')) = ''kotikbai@timophei.ru'')';
  end if;
end $$;

/* ------------------------------------------------------------------ grants */

revoke all on function public.get_kischat_limited_catalog() from public, anon;
revoke all on function public.buy_kischat_limited_gift(uuid, text) from public, anon;
revoke all on function public.get_kischat_limited_my_gifts(text) from public, anon;
revoke all on function public.get_kischat_limited_gift(uuid) from public, anon;
revoke all on function public.transfer_kischat_limited_gift(uuid, text) from public, anon;
revoke all on function public.get_kischat_limited_notifications() from public, anon;
revoke all on function public.mark_kischat_limited_notifications_read(uuid[]) from public, anon;
revoke all on function public.get_kischat_limited_marketplace(text) from public, anon;
revoke all on function public.create_kischat_limited_listing(uuid, integer) from public, anon;
revoke all on function public.cancel_kischat_limited_listing(uuid) from public, anon;
revoke all on function public.buy_kischat_limited_listing(uuid, text) from public, anon;
revoke all on function public.admin_create_kischat_limited_collection(text, text, text, text, text, integer, integer, text) from public, anon;
revoke all on function public.admin_update_kischat_limited_collection(uuid, text, text, text, text, text, integer, integer) from public, anon;
revoke all on function public.admin_start_kischat_limited_collection(uuid) from public, anon;
revoke all on function public.admin_end_kischat_limited_collection(uuid) from public, anon;
revoke all on function public.admin_grant_kischat_limited_gift(uuid, text) from public, anon;
revoke all on function public.admin_get_kischat_limited_stats() from public, anon;

grant execute on function public.get_kischat_limited_catalog() to authenticated;
grant execute on function public.buy_kischat_limited_gift(uuid, text) to authenticated;
grant execute on function public.get_kischat_limited_my_gifts(text) to authenticated;
grant execute on function public.get_kischat_limited_gift(uuid) to authenticated;
grant execute on function public.transfer_kischat_limited_gift(uuid, text) to authenticated;
grant execute on function public.get_kischat_limited_notifications() to authenticated;
grant execute on function public.mark_kischat_limited_notifications_read(uuid[]) to authenticated;
grant execute on function public.get_kischat_limited_marketplace(text) to authenticated;
grant execute on function public.create_kischat_limited_listing(uuid, integer) to authenticated;
grant execute on function public.cancel_kischat_limited_listing(uuid) to authenticated;
grant execute on function public.buy_kischat_limited_listing(uuid, text) to authenticated;
grant execute on function public.admin_create_kischat_limited_collection(text, text, text, text, text, integer, integer, text) to authenticated;
grant execute on function public.admin_update_kischat_limited_collection(uuid, text, text, text, text, text, integer, integer) to authenticated;
grant execute on function public.admin_start_kischat_limited_collection(uuid) to authenticated;
grant execute on function public.admin_end_kischat_limited_collection(uuid) to authenticated;
grant execute on function public.admin_grant_kischat_limited_gift(uuid, text) to authenticated;
grant execute on function public.admin_get_kischat_limited_stats() to authenticated;
