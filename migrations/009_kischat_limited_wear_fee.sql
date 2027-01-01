-- KisChat Limited Gifts 009: витрина подарков только на маркетплейсе,
-- «носить» подарок (цвет профиля + фоновые эмодзи) и платная передача 25 KisCoins.
-- Запустить один раз в Supabase SQL Editor после 007 и 008.

/* ------------------------------------------------------------------ appearance helpers */

alter table public.kischat_limited_collections
  add column if not exists wear_color text not null default '#6d5cff';

alter table public.kischat_limited_collections
  add column if not exists wear_emojis text[] not null default '{}'::text[];

create or replace function public.kischat_limited_normalize_color(p_color text)
returns text
language plpgsql
immutable
as $$
declare
  v text := lower(btrim(coalesce(p_color, '')));
begin
  if v = '' then
    return '#6d5cff';
  end if;
  if v !~ '^#[0-9a-f]{6}$' then
    raise exception 'Цвет профиля должен быть в формате #RRGGBB.';
  end if;
  return v;
end;
$$;

create or replace function public.kischat_limited_normalize_emojis(p_emojis text[])
returns text[]
language plpgsql
immutable
as $$
declare
  v_out text[] := '{}'::text[];
  v_seen text[] := '{}'::text[];
  v_item text;
begin
  if p_emojis is null then
    return v_out;
  end if;
  foreach v_item in array p_emojis loop
    v_item := btrim(coalesce(v_item, ''));
    if v_item = '' then
      continue;
    end if;
    if char_length(v_item) > 16 then
      raise exception 'Один эмодзи слишком длинный — максимум 16 символов.';
    end if;
    if not (v_item = any(v_seen)) then
      v_seen := array_append(v_seen, v_item);
      v_out := array_append(v_out, v_item);
    end if;
  end loop;
  if cardinality(v_out) > 12 then
    raise exception 'Фоновых эмодзи можно указать не больше 12.';
  end if;
  return v_out;
end;
$$;

revoke all on function public.kischat_limited_normalize_color(text) from public, anon, authenticated;
revoke all on function public.kischat_limited_normalize_emojis(text[]) from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'kischat_limited_collections_wear_color_check') then
    alter table public.kischat_limited_collections
      add constraint kischat_limited_collections_wear_color_check check (wear_color ~ '^#[0-9a-f]{6}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'kischat_limited_collections_wear_emojis_check') then
    alter table public.kischat_limited_collections
      add constraint kischat_limited_collections_wear_emojis_check check (cardinality(wear_emojis) <= 12);
  end if;
end $$;

/* ------------------------------------------------------------------ worn gifts table */

create table if not exists public.kischat_limited_worn (
  user_id uuid primary key,
  gift_id uuid not null unique references public.kischat_limited_gifts(id) on delete cascade,
  collection_id uuid not null references public.kischat_limited_collections(id) on delete restrict,
  worn_at timestamptz not null default now()
);

alter table public.kischat_limited_worn enable row level security;
revoke all on public.kischat_limited_worn from public, anon, authenticated;

create index if not exists kischat_limited_worn_gift_idx
  on public.kischat_limited_worn (gift_id);

-- Любая смена владельца (передача, продажа на маркетплейсе) снимает подарок с профиля.
create or replace function public.kischat_limited_clear_worn_on_owner_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.owner_id is distinct from old.owner_id then
    delete from public.kischat_limited_worn where gift_id = new.id;
  end if;
  return new;
end;
$$;

revoke all on function public.kischat_limited_clear_worn_on_owner_change() from public, anon, authenticated;

drop trigger if exists kischat_limited_gifts_clear_worn on public.kischat_limited_gifts;
create trigger kischat_limited_gifts_clear_worn
  after update of owner_id on public.kischat_limited_gifts
  for each row execute function public.kischat_limited_clear_worn_on_owner_change();

/* ------------------------------------------------------------------ public RPCs */

-- Каталог запущенных и завершённых коллекций (используется витриной маркетплейса).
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
      'wear_color', c.wear_color,
      'wear_emojis', to_jsonb(c.wear_emojis),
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

-- Подарки текущего пользователя (с признаком «надет» и оформлением).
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
      'is_worn', exists (
        select 1 from public.kischat_limited_worn w
         where w.user_id = v_uid and w.gift_id = g.id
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
  left join public.kischat_limited_listings l on l.gift_id = g.id and l.status = 'active'
  where g.owner_id = v_uid;

  return v_result;
end;
$$;

-- Карточка подарка: данные, владелец, оформление и полная история владельцев.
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
    'wear_color', c.wear_color,
    'wear_emojis', to_jsonb(c.wear_emojis),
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
    'is_worn', exists (
      select 1 from public.kischat_limited_worn w
       where w.user_id = v_uid and w.gift_id = g.id
    ),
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

-- «Носить» подарок: владелец выбирает один gift, профиль получает цвет и эмодзи коллекции.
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

  delete from public.kischat_limited_worn
   where user_id = v_uid or gift_id = p_gift_id;

  insert into public.kischat_limited_worn (user_id, gift_id, collection_id, worn_at)
  values (v_uid, v_gift.id, v_col.id, now())
  returning * into v_row;

  return jsonb_build_object(
    'worn', true,
    'gift_id', v_gift.id,
    'collection_id', v_col.id,
    'title', v_col.title,
    'rarity', v_col.rarity,
    'serial_number', v_gift.serial_number,
    'serial_label', '#' || lpad(v_gift.serial_number::text, 3, '0'),
    'wear_color', v_col.wear_color,
    'wear_emojis', to_jsonb(v_col.wear_emojis),
    'worn_at', v_row.worn_at
  );
end;
$$;

-- Снять надетый подарок с профиля.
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

  return jsonb_build_object(
    'worn', false,
    'gift_id', v_prev,
    'removed', (v_prev is not null)
  );
end;
$$;

-- Оформление профиля (цвет + фоновые эмодзи) для себя или любого пользователя.
create or replace function public.get_kischat_limited_profile_appearance(p_user_id uuid default null)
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

  select jsonb_build_object(
    'worn', true,
    'user_id', v_target,
    'gift_id', g.id,
    'collection_id', c.id,
    'title', c.title,
    'rarity', c.rarity,
    'serial_number', g.serial_number,
    'serial_label', '#' || lpad(g.serial_number::text, 3, '0'),
    'wear_color', c.wear_color,
    'wear_emojis', to_jsonb(c.wear_emojis),
    'worn_at', w.worn_at
  )
  into v_result
  from public.kischat_limited_worn w
  join public.kischat_limited_gifts g on g.id = w.gift_id and g.owner_id = w.user_id
  join public.kischat_limited_collections c on c.id = g.collection_id
  where w.user_id = v_target;

  if v_result is null then
    return jsonb_build_object(
      'worn', false,
      'user_id', v_target,
      'wear_color', '',
      'wear_emojis', '[]'::jsonb
    );
  end if;
  return v_result;
end;
$$;

-- Передача подарка другому пользователю: 25 KisCoins списываются с отправителя атомарно.
create or replace function public.transfer_kischat_limited_gift(p_gift_id uuid, p_to_username text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_fee constant integer := 25;
  v_uid uuid := auth.uid();
  v_target text := lower(btrim(ltrim(coalesce(p_to_username, ''), '@')));
  v_recipient record;
  v_sender record;
  v_gift public.kischat_limited_gifts%rowtype;
  v_col public.kischat_limited_collections%rowtype;
  v_recipient_list record;
  v_balance integer;
  v_ledger_id text;
  v_event text;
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

  insert into public.kischat_wallets (user_id, balance, updated_at)
  values (v_uid, 0, now())
  on conflict (user_id) do nothing;

  select balance into v_balance
    from public.kischat_wallets
   where user_id = v_uid
     for update;
  if coalesce(v_balance, 0) < v_fee then
    raise exception 'Недостаточно KisCoins для передачи: нужно % KisCoins, на балансе %.', v_fee, coalesce(v_balance, 0);
  end if;

  update public.kischat_wallets
     set balance = balance - v_fee,
         updated_at = now()
   where user_id = v_uid
   returning balance into v_balance;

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

  delete from public.kischat_limited_worn where gift_id = v_gift.id;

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

  -- Журнал KisCoins: пробуем допустимые event_type и два варианта колонок.
  v_ledger_id := null;
  foreach v_event in array array['limited_gift_transfer_fee', 'gift_transfer', 'gift_purchase', 'gift'] loop
    exit when v_ledger_id is not null;
    begin
      insert into public.kischat_coin_ledger
        (user_id, amount_delta, event_type, description, created_by, created_at)
      values
        (v_uid, -v_fee, v_event,
         'Передача лимитированного подарка «' || v_col.title || '» #' || lpad(v_gift.serial_number::text, 3, '0'),
         v_uid, now())
      returning id::text into v_ledger_id;
    exception when others then
      begin
        insert into public.kischat_coin_ledger
          (user_id, amount_delta, event_type, description, created_at)
        values
          (v_uid, -v_fee, v_event,
           'Передача лимитированного подарка «' || v_col.title || '» #' || lpad(v_gift.serial_number::text, 3, '0'),
           now())
        returning id::text into v_ledger_id;
      exception when others then
        v_ledger_id := null;
      end;
    end;
  end loop;
  if v_ledger_id is null then
    raise warning 'transfer_kischat_limited_gift: ledger insert skipped for gift %', v_gift.id;
  end if;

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
    'recipient_display_name', v_recipient.display_name,
    'fee', v_fee,
    'balance', v_balance
  );
end;
$$;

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
      'wear_color', c.wear_color,
      'wear_emojis', to_jsonb(c.wear_emojis),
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

/* ------------------------------------------------------------------ admin RPCs */

-- Сигнатуры без оформления профиля удаляются, чтобы не было перегрузки при вызове из PostgREST.
drop function if exists public.admin_create_kischat_limited_collection(text, text, text, text, text, integer, integer, text);
drop function if exists public.admin_update_kischat_limited_collection(uuid, text, text, text, text, text, integer, integer);

create or replace function public.admin_create_kischat_limited_collection(
  p_title text,
  p_description text,
  p_image_url text,
  p_model_path text,
  p_rarity text,
  p_total_supply integer,
  p_price integer,
  p_status text default 'draft',
  p_wear_color text default '#6d5cff',
  p_wear_emojis text[] default '{}'::text[]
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
  v_color text := public.kischat_limited_normalize_color(p_wear_color);
  v_emojis text[] := public.kischat_limited_normalize_emojis(p_wear_emojis);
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
      (title, description, image_url, model_path, rarity, total_supply, price, status,
       wear_color, wear_emojis, created_by, launched_at)
    values
      (v_title, v_desc, v_image, v_model, v_rarity, p_total_supply, p_price, v_status,
       v_color, v_emojis, v_uid,
       case when v_status = 'active' then now() else null end)
    returning * into v_row;
  exception when unique_violation then
    raise exception 'Коллекция с названием «%» уже существует.', v_title;
  end;

  insert into public.kischat_limited_admin_log (admin_id, action, details)
  values (v_uid, 'create_collection', jsonb_build_object(
    'collection_id', v_row.id, 'title', v_row.title, 'rarity', v_row.rarity,
    'total_supply', v_row.total_supply, 'price', v_row.price, 'status', v_row.status,
    'wear_color', v_row.wear_color, 'wear_emojis', to_jsonb(v_row.wear_emojis)
  ));

  return jsonb_build_object(
    'id', v_row.id, 'title', v_row.title, 'rarity', v_row.rarity,
    'total_supply', v_row.total_supply, 'price', v_row.price, 'status', v_row.status,
    'wear_color', v_row.wear_color, 'wear_emojis', to_jsonb(v_row.wear_emojis),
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
  p_price integer,
  p_wear_color text default '#6d5cff',
  p_wear_emojis text[] default '{}'::text[]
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
  v_color text := public.kischat_limited_normalize_color(p_wear_color);
  v_emojis text[] := public.kischat_limited_normalize_emojis(p_wear_emojis);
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
         wear_color = v_color,
         wear_emojis = v_emojis,
         updated_at = now()
   where id = v_row.id
   returning * into v_row;

  insert into public.kischat_limited_admin_log (admin_id, action, details)
  values (v_uid, 'update_collection', jsonb_build_object(
    'collection_id', v_row.id, 'title', v_row.title, 'rarity', v_row.rarity,
    'total_supply', v_row.total_supply, 'price', v_row.price, 'status', v_row.status,
    'wear_color', v_row.wear_color, 'wear_emojis', to_jsonb(v_row.wear_emojis)
  ));

  return jsonb_build_object(
    'id', v_row.id, 'title', v_row.title, 'description', v_row.description,
    'image_url', v_row.image_url, 'model_path', v_row.model_path,
    'rarity', v_row.rarity, 'total_supply', v_row.total_supply,
    'issued_count', v_row.issued_count, 'price', v_row.price,
    'status', v_row.status, 'wear_color', v_row.wear_color,
    'wear_emojis', to_jsonb(v_row.wear_emojis), 'updated_at', v_row.updated_at
  );
end;
$$;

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
      'wear_color', c.wear_color,
      'wear_emojis', to_jsonb(c.wear_emojis),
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
            'acquired_price', g.acquired_price,
            'is_worn', exists (
              select 1 from public.kischat_limited_worn w
               where w.gift_id = g.id and w.user_id = g.owner_id
            )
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

/* ------------------------------------------------------------------ grants */

revoke all on function public.get_kischat_limited_catalog() from public, anon;
revoke all on function public.get_kischat_limited_my_gifts(text) from public, anon;
revoke all on function public.get_kischat_limited_gift(uuid) from public, anon;
revoke all on function public.wear_kischat_limited_gift(uuid) from public, anon;
revoke all on function public.unwear_kischat_limited_gift() from public, anon;
revoke all on function public.get_kischat_limited_profile_appearance(uuid) from public, anon;
revoke all on function public.transfer_kischat_limited_gift(uuid, text) from public, anon;
revoke all on function public.get_kischat_limited_marketplace(text) from public, anon;
revoke all on function public.admin_create_kischat_limited_collection(text, text, text, text, text, integer, integer, text, text, text[]) from public, anon;
revoke all on function public.admin_update_kischat_limited_collection(uuid, text, text, text, text, text, integer, integer, text, text[]) from public, anon;
revoke all on function public.admin_get_kischat_limited_stats() from public, anon;

grant execute on function public.get_kischat_limited_catalog() to authenticated;
grant execute on function public.get_kischat_limited_my_gifts(text) to authenticated;
grant execute on function public.get_kischat_limited_gift(uuid) to authenticated;
grant execute on function public.wear_kischat_limited_gift(uuid) to authenticated;
grant execute on function public.unwear_kischat_limited_gift() to authenticated;
grant execute on function public.get_kischat_limited_profile_appearance(uuid) to authenticated;
grant execute on function public.transfer_kischat_limited_gift(uuid, text) to authenticated;
grant execute on function public.get_kischat_limited_marketplace(text) to authenticated;
grant execute on function public.admin_create_kischat_limited_collection(text, text, text, text, text, integer, integer, text, text, text[]) to authenticated;
grant execute on function public.admin_update_kischat_limited_collection(uuid, text, text, text, text, text, integer, integer, text, text[]) to authenticated;
grant execute on function public.admin_get_kischat_limited_stats() to authenticated;
