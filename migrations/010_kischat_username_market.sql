-- KisChat Beta 13 · 010: вход по QR-коду, маркетплейс коллекционных
-- юзернеймов с подписью под @ником, коллекционные ники в профиле,
-- а также список лимитированных NFT-подарков пользователя для раздела
-- «Полученные подарки».
-- Запустить один раз в Supabase SQL Editor после 009.

/* ==========================================================================
   QR LOGIN
   ========================================================================== */

create table if not exists public.kischat_qr_login_sessions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'consumed', 'expired')),
  access_token text,
  refresh_token text,
  link_id uuid,
  approved_by uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '3 minutes'),
  approved_at timestamptz,
  consumed_at timestamptz
);

create index if not exists kischat_qr_login_sessions_link_idx
  on public.kischat_qr_login_sessions (link_id);

create index if not exists kischat_qr_login_sessions_created_idx
  on public.kischat_qr_login_sessions (created_at desc);

alter table public.kischat_qr_login_sessions enable row level security;
revoke all on public.kischat_qr_login_sessions from public, anon, authenticated;

-- Одноразовый высокоэнтропийный код для нового входа. Живёт 3 минуты.
create or replace function public.create_kischat_qr_login()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
  v_row public.kischat_qr_login_sessions%rowtype;
begin
  delete from public.kischat_qr_login_sessions
   where created_at < now() - interval '7 days';

  v_code := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.kischat_qr_login_sessions (code)
  values (v_code)
  returning * into v_row;

  return jsonb_build_object(
    'code', v_row.code,
    'expires_at', v_row.expires_at,
    'expires_in', 180
  );
end;
$$;

-- Проверка статуса кода новым устройством. Одобренную сессию отдаёт один раз.
create or replace function public.get_kischat_qr_login_status(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := btrim(coalesce(p_code, ''));
  v_row public.kischat_qr_login_sessions%rowtype;
begin
  if v_code = '' then
    return jsonb_build_object('status', 'expired');
  end if;

  select * into v_row
    from public.kischat_qr_login_sessions
   where code = v_code
     for update;
  if not found then
    return jsonb_build_object('status', 'expired');
  end if;

  if v_row.status = 'pending' then
    if v_row.expires_at < now() then
      update public.kischat_qr_login_sessions
         set status = 'expired'
       where id = v_row.id;
      return jsonb_build_object('status', 'expired');
    end if;
    return jsonb_build_object('status', 'pending', 'expires_at', v_row.expires_at);
  end if;

  if v_row.status = 'approved' then
    update public.kischat_qr_login_sessions
       set status = 'consumed', consumed_at = now()
     where id = v_row.id;
    return jsonb_build_object(
      'status', 'approved',
      'access_token', v_row.access_token,
      'refresh_token', v_row.refresh_token,
      'link_id', v_row.link_id
    );
  end if;

  return jsonb_build_object('status', v_row.status);
end;
$$;

-- Подтверждение входа с уже авторизованного устройства: оно передаёт свою сессию.
create or replace function public.approve_kischat_qr_login(
  p_code text,
  p_access_token text,
  p_refresh_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := btrim(coalesce(p_code, ''));
  v_access text := btrim(coalesce(p_access_token, ''));
  v_refresh text := btrim(coalesce(p_refresh_token, ''));
  v_link uuid := gen_random_uuid();
  v_row public.kischat_qr_login_sessions%rowtype;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт на этом устройстве.';
  end if;
  if v_code = '' then
    raise exception 'Код входа не указан.';
  end if;
  if v_access = '' or v_refresh = '' then
    raise exception 'Не удалось получить сессию текущего устройства.';
  end if;
  if char_length(v_access) > 4096 or char_length(v_refresh) > 4096 then
    raise exception 'Сессия слишком большая.';
  end if;

  select * into v_row
    from public.kischat_qr_login_sessions
   where code = v_code
     for update;
  if not found then
    raise exception 'Код входа не найден.';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'Код уже использован или устарел.';
  end if;
  if v_row.expires_at < now() then
    raise exception 'Срок действия QR-кода истёк. Обнови код на другом устройстве.';
  end if;

  update public.kischat_qr_login_sessions
     set status = 'approved',
         access_token = v_access,
         refresh_token = v_refresh,
         link_id = v_link,
         approved_by = v_uid,
         approved_at = now()
   where id = v_row.id;

  return jsonb_build_object('ok', true, 'link_id', v_link, 'expires_at', v_row.expires_at);
end;
$$;

-- Синхронизация пары токенов между двумя устройствами после QR-входа,
-- чтобы ротация refresh_token не разлогинивала одно из них.
create or replace function public.sync_kischat_qr_session(
  p_link_id uuid,
  p_access_token text default null,
  p_refresh_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_access text := nullif(btrim(coalesce(p_access_token, '')), '');
  v_refresh text := nullif(btrim(coalesce(p_refresh_token, '')), '');
  v_row public.kischat_qr_login_sessions%rowtype;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;
  if p_link_id is null then
    return jsonb_build_object('ok', false);
  end if;

  select * into v_row
    from public.kischat_qr_login_sessions
   where link_id = p_link_id
     for update;
  if not found then
    return jsonb_build_object('ok', false);
  end if;

  if v_access is not null and v_refresh is not null then
    if char_length(v_access) > 4096 or char_length(v_refresh) > 4096 then
      raise exception 'Сессия слишком большая.';
    end if;
    update public.kischat_qr_login_sessions
       set access_token = v_access,
           refresh_token = v_refresh
     where id = v_row.id
     returning * into v_row;
  end if;

  return jsonb_build_object(
    'ok', true,
    'access_token', v_row.access_token,
    'refresh_token', v_row.refresh_token,
    'approved_by', v_row.approved_by
  );
end;
$$;

/* ==========================================================================
   COLLECTIBLE USERNAMES MARKETPLACE
   ========================================================================== */

create table if not exists public.kischat_username_listings (
  id uuid primary key default gen_random_uuid(),
  username text not null unique
    check (username = lower(username) and username ~ '^[a-z0-9_]{3,20}$'),
  caption text not null default ''
    check (char_length(caption) <= 80),
  rarity text not null default 'rare'
    check (rarity in ('common', 'rare', 'epic', 'legendary', 'mythic')),
  price integer not null default 1000
    check (price >= 0 and price <= 1000000),
  status text not null default 'available'
    check (status in ('available', 'sold', 'archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sold_to uuid,
  sold_at timestamptz,
  sold_price integer
);

create index if not exists kischat_username_listings_status_idx
  on public.kischat_username_listings (status, rarity, price);

alter table public.kischat_username_listings enable row level security;
revoke all on public.kischat_username_listings from public, anon, authenticated;

create table if not exists public.kischat_collectible_usernames (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  username text not null unique
    check (username = lower(username) and username ~ '^[a-z0-9_]{3,20}$'),
  caption text not null default ''
    check (char_length(caption) <= 80),
  rarity text not null default 'rare'
    check (rarity in ('common', 'rare', 'epic', 'legendary', 'mythic')),
  listing_id uuid references public.kischat_username_listings(id) on delete set null,
  acquired_price integer not null default 0,
  acquired_at timestamptz not null default now()
);

create index if not exists kischat_collectible_usernames_user_idx
  on public.kischat_collectible_usernames (user_id, acquired_at desc);

alter table public.kischat_collectible_usernames enable row level security;
revoke all on public.kischat_collectible_usernames from public, anon, authenticated;

-- Защита profiles.username: нельзя бесплатно занять выставленный на продажу
-- или уже принадлежащий другому коллекционеру юзернейм.
create or replace function public.kischat_guard_profile_username()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := lower(btrim(coalesce(new.username, '')));
begin
  if v_name = '' then
    return new;
  end if;

  if exists (
    select 1 from public.kischat_collectible_usernames cu
     where cu.username = v_name and cu.user_id <> new.id
  ) then
    raise exception 'Юзернейм @% принадлежит другому пользователю как коллекционный.', v_name;
  end if;

  if exists (
    select 1 from public.kischat_username_listings l
     where l.username = v_name
       and (l.sold_to is distinct from new.id)
  ) then
    raise exception 'Юзернейм @% выставлен на маркетплейсе — его можно купить в маркетплейсе юзернеймов.', v_name;
  end if;

  return new;
end;
$$;

revoke all on function public.kischat_guard_profile_username() from public, anon, authenticated;

drop trigger if exists kischat_profiles_guard_username on public.profiles;
create trigger kischat_profiles_guard_username
  before insert or update of username on public.profiles
  for each row execute function public.kischat_guard_profile_username();

/* ------------------------------------------------------------------ public RPCs */

-- Витрина доступных коллекционных юзернеймов.
create or replace function public.get_kischat_username_marketplace(p_sort text default 'rarity')
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_sort text := lower(btrim(coalesce(p_sort, 'rarity')));
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', l.id,
      'username', l.username,
      'caption', l.caption,
      'rarity', l.rarity,
      'price', l.price,
      'status', l.status,
      'created_at', l.created_at
    )
    order by
      case when v_sort = 'price_asc' then l.price end asc nulls last,
      case when v_sort = 'price_desc' then l.price end desc nulls last,
      case when v_sort = 'new' then l.created_at end desc nulls last,
      case when v_sort = 'rarity' then
        case l.rarity
          when 'mythic' then 5
          when 'legendary' then 4
          when 'epic' then 3
          when 'rare' then 2
          else 1
        end
      end desc nulls last,
      l.price asc,
      l.created_at asc
  ), '[]'::jsonb)
  into v_result
  from public.kischat_username_listings l
  where l.status = 'available';

  return v_result;
end;
$$;

-- Коллекционные юзернеймы пользователя (для профиля и «Моей коллекции»).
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
  v_equipped jsonb;
  v_collection jsonb;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;
  if v_target is null then
    raise exception 'Пользователь не указан.';
  end if;

  select lower(coalesce(username, '')) into v_current
    from public.profiles
   where id = v_target;
  if not found then
    raise exception 'Пользователь не найден.';
  end if;

  select jsonb_build_object(
    'id', cu.id,
    'username', cu.username,
    'caption', cu.caption,
    'rarity', cu.rarity,
    'acquired_at', cu.acquired_at,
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
    'equipped', v_equipped,
    'collection', coalesce(v_collection, '[]'::jsonb)
  );
end;
$$;

-- Покупка коллекционного юзернейма за KisCoins. Ник сразу надевается на профиль.
create or replace function public.buy_kischat_username(p_listing_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_listing public.kischat_username_listings%rowtype;
  v_owned public.kischat_collectible_usernames%rowtype;
  v_balance integer;
  v_ledger_id text;
  v_event text;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт, чтобы купить юзернейм.';
  end if;
  if p_listing_id is null then
    raise exception 'Юзернейм не указан.';
  end if;

  select * into v_listing
    from public.kischat_username_listings
   where id = p_listing_id
     for update;
  if not found then
    raise exception 'Юзернейм не найден.';
  end if;
  if v_listing.status <> 'available' then
    raise exception 'Этот юзернейм уже продан или снят с продажи.';
  end if;
  if exists (
    select 1 from public.kischat_collectible_usernames cu
     where cu.username = v_listing.username
  ) then
    raise exception 'Этот юзернейм уже принадлежит коллекционеру.';
  end if;
  if exists (
    select 1 from public.profiles p
     where lower(coalesce(p.username, '')) = v_listing.username
  ) then
    raise exception 'Юзернейм @% уже занят другим пользователем.', v_listing.username;
  end if;

  insert into public.kischat_wallets (user_id, balance, updated_at)
  values (v_uid, 0, now())
  on conflict (user_id) do nothing;

  select balance into v_balance
    from public.kischat_wallets
   where user_id = v_uid
     for update;
  if coalesce(v_balance, 0) < v_listing.price then
    raise exception 'Недостаточно KisCoins: нужно %, на балансе %.', v_listing.price, coalesce(v_balance, 0);
  end if;

  if v_listing.price > 0 then
    update public.kischat_wallets
       set balance = balance - v_listing.price,
           updated_at = now()
     where user_id = v_uid
     returning balance into v_balance;
  end if;

  insert into public.kischat_collectible_usernames
    (user_id, username, caption, rarity, listing_id, acquired_price)
  values
    (v_uid, v_listing.username, v_listing.caption, v_listing.rarity, v_listing.id, v_listing.price)
  returning * into v_owned;

  update public.kischat_username_listings
     set status = 'sold',
         sold_to = v_uid,
         sold_at = now(),
         sold_price = v_listing.price,
         updated_at = now()
   where id = v_listing.id;

  update public.profiles
     set username = v_listing.username
   where id = v_uid;

  -- Зеркало в журнал KisCoins; если схема журнала отличается, покупка не ломается.
  v_ledger_id := null;
  foreach v_event in array array['username_purchase', 'collectible_username_purchase', 'gift_purchase', 'gift'] loop
    exit when v_ledger_id is not null;
    begin
      insert into public.kischat_coin_ledger
        (user_id, amount_delta, event_type, description, created_by, created_at)
      values
        (v_uid, -v_listing.price, v_event,
         'Покупка коллекционного юзернейма @' || v_listing.username,
         v_uid, now())
      returning id::text into v_ledger_id;
    exception when others then
      begin
        insert into public.kischat_coin_ledger
          (user_id, amount_delta, event_type, description, created_at)
        values
          (v_uid, -v_listing.price, v_event,
           'Покупка коллекционного юзернейма @' || v_listing.username,
           now())
        returning id::text into v_ledger_id;
      exception when others then
        v_ledger_id := null;
      end;
    end;
  end loop;
  if v_ledger_id is null then
    raise warning 'buy_kischat_username: ledger insert skipped for %', v_listing.id;
  end if;

  return jsonb_build_object(
    'listing_id', v_listing.id,
    'username', v_owned.username,
    'caption', v_owned.caption,
    'rarity', v_owned.rarity,
    'price', v_listing.price,
    'balance', v_balance,
    'acquired_at', v_owned.acquired_at
  );
end;
$$;

-- Надеть купленный коллекционный юзернейм на профиль.
create or replace function public.equip_kischat_collectible_username(p_username text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_username text := lower(btrim(ltrim(coalesce(p_username, ''), '@')));
  v_owned public.kischat_collectible_usernames%rowtype;
begin
  if v_uid is null then
    raise exception 'Нужно войти в аккаунт.';
  end if;
  if v_username = '' then
    raise exception 'Юзернейм не указан.';
  end if;

  select * into v_owned
    from public.kischat_collectible_usernames
   where username = v_username
     and user_id = v_uid;
  if not found then
    raise exception 'Этот коллекционный юзернейм тебе не принадлежит.';
  end if;
  if exists (
    select 1 from public.profiles p
     where lower(coalesce(p.username, '')) = v_username
       and p.id <> v_uid
  ) then
    raise exception 'Юзернейм @% сейчас занят другим пользователем.', v_username;
  end if;

  update public.profiles
     set username = v_username
   where id = v_uid;

  return jsonb_build_object(
    'equipped', true,
    'username', v_owned.username,
    'caption', v_owned.caption,
    'rarity', v_owned.rarity
  );
end;
$$;

/* ------------------------------------------------------------------ admin RPCs */

create or replace function public.admin_create_kischat_username_listing(
  p_username text,
  p_caption text default '',
  p_rarity text default 'rare',
  p_price integer default 1000
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_username text := lower(btrim(ltrim(coalesce(p_username, ''), '@')));
  v_caption text := btrim(coalesce(p_caption, ''));
  v_rarity text := lower(btrim(coalesce(p_rarity, 'rare')));
  v_row public.kischat_username_listings%rowtype;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'kotikbai@timophei.ru' then
    raise exception 'Управлять маркетплейсом юзернеймов может только владелец KisChat.';
  end if;
  if v_username !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'Юзернейм: 3–20 символов, только латиница, цифры и _.';
  end if;
  if char_length(v_caption) > 80 then
    raise exception 'Подпись под ником — максимум 80 символов.';
  end if;
  if v_rarity not in ('common', 'rare', 'epic', 'legendary', 'mythic') then
    raise exception 'Редкость должна быть одной из: common, rare, epic, legendary, mythic.';
  end if;
  if p_price is null or p_price < 0 or p_price > 1000000 then
    raise exception 'Цена должна быть от 0 до 1 000 000 KisCoins.';
  end if;
  if exists (select 1 from public.profiles p where lower(coalesce(p.username, '')) = v_username) then
    raise exception 'Юзернейм @% уже занят пользователем.', v_username;
  end if;
  if exists (select 1 from public.kischat_collectible_usernames cu where cu.username = v_username) then
    raise exception 'Юзернейм @% уже принадлежит коллекционеру.', v_username;
  end if;
  if exists (select 1 from public.kischat_username_listings l where l.username = v_username) then
    raise exception 'Юзернейм @% уже есть в маркетплейсе.', v_username;
  end if;

  insert into public.kischat_username_listings
    (username, caption, rarity, price, created_by)
  values
    (v_username, v_caption, v_rarity, p_price, v_uid)
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'username', v_row.username,
    'caption', v_row.caption,
    'rarity', v_row.rarity,
    'price', v_row.price,
    'status', v_row.status,
    'created_at', v_row.created_at
  );
end;
$$;

create or replace function public.admin_update_kischat_username_listing(
  p_id uuid,
  p_caption text,
  p_rarity text,
  p_price integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_caption text := btrim(coalesce(p_caption, ''));
  v_rarity text := lower(btrim(coalesce(p_rarity, 'rare')));
  v_row public.kischat_username_listings%rowtype;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'kotikbai@timophei.ru' then
    raise exception 'Управлять маркетплейсом юзернеймов может только владелец KisChat.';
  end if;
  if p_id is null then
    raise exception 'Объявление не указано.';
  end if;
  if char_length(v_caption) > 80 then
    raise exception 'Подпись под ником — максимум 80 символов.';
  end if;
  if v_rarity not in ('common', 'rare', 'epic', 'legendary', 'mythic') then
    raise exception 'Редкость должна быть одной из: common, rare, epic, legendary, mythic.';
  end if;
  if p_price is null or p_price < 0 or p_price > 1000000 then
    raise exception 'Цена должна быть от 0 до 1 000 000 KisCoins.';
  end if;

  select * into v_row
    from public.kischat_username_listings
   where id = p_id
     for update;
  if not found then
    raise exception 'Юзернейм не найден.';
  end if;

  update public.kischat_username_listings
     set caption = v_caption,
         rarity = v_rarity,
         price = p_price,
         updated_at = now()
   where id = v_row.id
   returning * into v_row;

  if v_row.status = 'sold' then
    update public.kischat_collectible_usernames
       set caption = v_caption,
           rarity = v_rarity
     where listing_id = v_row.id;
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'username', v_row.username,
    'caption', v_row.caption,
    'rarity', v_row.rarity,
    'price', v_row.price,
    'status', v_row.status,
    'updated_at', v_row.updated_at
  );
end;
$$;

create or replace function public.admin_delete_kischat_username_listing(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_row public.kischat_username_listings%rowtype;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'kotikbai@timophei.ru' then
    raise exception 'Управлять маркетплейсом юзернеймов может только владелец KisChat.';
  end if;
  if p_id is null then
    raise exception 'Объявление не указано.';
  end if;

  select * into v_row
    from public.kischat_username_listings
   where id = p_id
     for update;
  if not found then
    raise exception 'Юзернейм не найден.';
  end if;
  if v_row.status = 'sold' then
    raise exception 'Проданный юзернейм нельзя удалить.';
  end if;

  delete from public.kischat_username_listings where id = v_row.id;
  return jsonb_build_object('ok', true, 'id', v_row.id, 'username', v_row.username);
end;
$$;

create or replace function public.admin_get_kischat_username_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_listings jsonb;
  v_summary jsonb;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'kotikbai@timophei.ru' then
    raise exception 'Статистика маркетплейса юзернеймов доступна только владельцу KisChat.';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', l.id,
      'username', l.username,
      'caption', l.caption,
      'rarity', l.rarity,
      'price', l.price,
      'status', l.status,
      'created_at', l.created_at,
      'sold_at', l.sold_at,
      'sold_price', l.sold_price,
      'sold_to_username', coalesce(p.username, '')
    )
    order by l.created_at desc
  ), '[]'::jsonb)
  into v_listings
  from public.kischat_username_listings l
  left join public.profiles p on p.id = l.sold_to;

  select jsonb_build_object(
    'total', (select count(*) from public.kischat_username_listings),
    'available', (select count(*) from public.kischat_username_listings where status = 'available'),
    'sold', (select count(*) from public.kischat_username_listings where status = 'sold'),
    'revenue', coalesce((select sum(sold_price) from public.kischat_username_listings where status = 'sold'), 0)
  ) into v_summary;

  return jsonb_build_object('listings', v_listings, 'summary', v_summary);
end;
$$;

/* ==========================================================================
   LIMITED NFT GIFTS OF ANY USER (for «Полученные подарки»)
   ========================================================================== */

create or replace function public.get_kischat_limited_user_gifts(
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
      'id', g.id,
      'collection_id', c.id,
      'title', c.title,
      'description', c.description,
      'image_url', c.image_url,
      'model_path', c.model_path,
      'rarity', c.rarity,
      'wear_color', c.wear_color,
      'wear_emojis', to_jsonb(c.wear_emojis),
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
      'owner_username', coalesce(op.username, ''),
      'owner_display_name', coalesce(op.display_name, ''),
      'is_self', (g.owner_id = v_uid),
      'is_worn', exists (
        select 1 from public.kischat_limited_worn w
         where w.user_id = v_target and w.gift_id = g.id
      ),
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
  left join public.profiles op on op.id = g.owner_id
  left join public.kischat_limited_listings l on l.gift_id = g.id and l.status = 'active'
  where g.owner_id = v_target;

  return v_result;
end;
$$;

/* ------------------------------------------------------------------ seed listings */

insert into public.kischat_username_listings (username, caption, rarity, price)
select v.username, v.caption, v.rarity, v.price
from (values
  ('kis',     'Первый юзернейм KisChat ✦ Mythic',    'mythic',    10000),
  ('chat',    'Коллекционный юзернейм ✦ Epic',        'epic',       5000),
  ('heart',   'Коллекционный юзернейм ✦ Epic',        'epic',       3500),
  ('angel',   'Коллекционный юзернейм ✦ Legendary',   'legendary',  3000),
  ('devil',   'Коллекционный юзернейм ✦ Legendary',   'legendary',  3000),
  ('kotik',   'Коллекционный юзернейм ✦ Legendary',   'legendary',  2500),
  ('olivia',  'Коллекционный юзернейм ✦ Legendary',   'legendary',  2500),
  ('moon',    'Коллекционный юзернейм ✦ Rare',        'rare',       1200),
  ('star',    'Коллекционный юзернейм ✦ Rare',        'rare',       1200),
  ('cat',     'Коллекционный юзернейм ✦ Rare',        'rare',        900)
) as v(username, caption, rarity, price)
where not exists (select 1 from public.profiles p where lower(coalesce(p.username, '')) = v.username)
  and not exists (select 1 from public.kischat_username_listings l where l.username = v.username)
  and not exists (select 1 from public.kischat_collectible_usernames cu where cu.username = v.username);

/* ------------------------------------------------------------------ grants */

revoke all on function public.create_kischat_qr_login() from public;
revoke all on function public.get_kischat_qr_login_status(text) from public;
revoke all on function public.approve_kischat_qr_login(text, text, text) from public, anon;
revoke all on function public.sync_kischat_qr_session(uuid, text, text) from public, anon;
revoke all on function public.get_kischat_username_marketplace(text) from public, anon;
revoke all on function public.get_kischat_user_usernames(uuid) from public, anon;
revoke all on function public.buy_kischat_username(uuid) from public, anon;
revoke all on function public.equip_kischat_collectible_username(text) from public, anon;
revoke all on function public.admin_create_kischat_username_listing(text, text, text, integer) from public, anon;
revoke all on function public.admin_update_kischat_username_listing(uuid, text, text, integer) from public, anon;
revoke all on function public.admin_delete_kischat_username_listing(uuid) from public, anon;
revoke all on function public.admin_get_kischat_username_stats() from public, anon;
revoke all on function public.get_kischat_limited_user_gifts(uuid, text) from public, anon;

grant execute on function public.create_kischat_qr_login() to anon, authenticated;
grant execute on function public.get_kischat_qr_login_status(text) to anon, authenticated;
grant execute on function public.approve_kischat_qr_login(text, text, text) to authenticated;
grant execute on function public.sync_kischat_qr_session(uuid, text, text) to authenticated;
grant execute on function public.get_kischat_username_marketplace(text) to authenticated;
grant execute on function public.get_kischat_user_usernames(uuid) to authenticated;
grant execute on function public.buy_kischat_username(uuid) to authenticated;
grant execute on function public.equip_kischat_collectible_username(text) to authenticated;
grant execute on function public.admin_create_kischat_username_listing(text, text, text, integer) to authenticated;
grant execute on function public.admin_update_kischat_username_listing(uuid, text, text, integer) to authenticated;
grant execute on function public.admin_delete_kischat_username_listing(uuid) to authenticated;
grant execute on function public.admin_get_kischat_username_stats() to authenticated;
grant execute on function public.get_kischat_limited_user_gifts(uuid, text) to authenticated;
