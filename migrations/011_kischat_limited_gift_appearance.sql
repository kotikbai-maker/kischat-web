-- KisChat Beta 13 · 011: индивидуальное оформление каждого лимитированного
-- подарка (случайный цвет профиля + случайные фоновые эмодзи при выпуске),
-- кастомизация оформления за 50 KisCoins и обновлённые RPC, читающие
-- оформление конкретного экземпляра вместо оформления коллекции.
-- Запустить один раз в Supabase SQL Editor после 010.

/* ==========================================================================
   PER-GIFT APPEARANCE COLUMNS
   ========================================================================== */

alter table public.kischat_limited_gifts
  add column if not exists wear_color text;

alter table public.kischat_limited_gifts
  add column if not exists wear_emojis text[];

alter table public.kischat_limited_gifts
  add column if not exists appearance_custom boolean not null default false;

-- Палитра тёплых и холодных неоновых цветов для случайного оформления подарка.
create or replace function public.kischat_limited_random_color()
returns text
language sql
volatile
as $$
  select (array[
    '#ff5d8f', '#8b5cf6', '#38bdf8', '#34d399', '#fbbf24', '#fb7185',
    '#f97316', '#22d3ee', '#a78bfa', '#4ade80', '#f472b6', '#2dd4bf',
    '#e879f9', '#818cf8', '#f59e0b', '#60a5fa'
  ])[1 + floor(random() * 16)::int];
$$;

-- Случайный набор из 3–4 разных эмодзи для фонового слоя профиля.
create or replace function public.kischat_limited_random_emojis()
returns text[]
language plpgsql
volatile
as $$
declare
  v_pool text[] := array[
    '✨', '💖', '⭐', '🔥', '💎', '🌙', '⚡', '👑', '🍀', '🪐',
    '🌊', '🦋', '🍒', '🎀', '🕊️', '🌺', '💫', '✦', '☁️', '🍭'
  ];
  v_out text[] := '{}'::text[];
  v_pick text;
  v_need integer := 3 + floor(random() * 2)::int;
begin
  while cardinality(v_out) < v_need loop
    v_pick := v_pool[1 + floor(random() * cardinality(v_pool))::int];
    if not (v_pick = any(v_out)) then
      v_out := array_append(v_out, v_pick);
    end if;
  end loop;
  return v_out;
end;
$$;

revoke all on function public.kischat_limited_random_color() from public, anon, authenticated;
revoke all on function public.kischat_limited_random_emojis() from public, anon, authenticated;

-- Заполнить оформление у уже выпущенных экземпляров (каждому — своё).
update public.kischat_limited_gifts
   set wear_color = public.kischat_limited_random_color(),
       wear_emojis = public.kischat_limited_random_emojis()
 where wear_color is null
    or btrim(wear_color) = ''
    or wear_emojis is null
    or cardinality(wear_emojis) = 0;

alter table public.kischat_limited_gifts
  alter column wear_color set not null;

alter table public.kischat_limited_gifts
  alter column wear_emojis set not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'kischat_limited_gifts_wear_color_check') then
    alter table public.kischat_limited_gifts
      add constraint kischat_limited_gifts_wear_color_check check (wear_color ~ '^#[0-9a-f]{6}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'kischat_limited_gifts_wear_emojis_check') then
    alter table public.kischat_limited_gifts
      add constraint kischat_limited_gifts_wear_emojis_check check (cardinality(wear_emojis) <= 12);
  end if;
end $$;

-- Каждый новый экземпляр получает случайное оформление, если его не задали явно.
create or replace function public.kischat_limited_gift_default_appearance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.wear_color is null or btrim(new.wear_color) = '' then
    new.wear_color := public.kischat_limited_random_color();
  end if;
  if new.wear_emojis is null or cardinality(new.wear_emojis) = 0 then
    new.wear_emojis := public.kischat_limited_random_emojis();
  end if;
  return new;
end;
$$;

revoke all on function public.kischat_limited_gift_default_appearance() from public, anon, authenticated;

drop trigger if exists kischat_limited_gifts_default_appearance on public.kischat_limited_gifts;
create trigger kischat_limited_gifts_default_appearance
  before insert on public.kischat_limited_gifts
  for each row execute function public.kischat_limited_gift_default_appearance();

/* ==========================================================================
   PUBLIC RPCs (read gift's own appearance)
   ========================================================================== */

-- Подарки текущего пользователя (с признаком «надет» и личным оформлением).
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
      'wear_color', coalesce(g.wear_color, c.wear_color),
      'wear_emojis', to_jsonb(coalesce(g.wear_emojis, c.wear_emojis)),
      'appearance_custom', g.appearance_custom,
      'collection_wear_color', c.wear_color,
      'collection_wear_emojis', to_jsonb(c.wear_emojis),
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

-- Карточка подарка: данные, владелец, личное оформление и история владельцев.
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
    'wear_color', coalesce(g.wear_color, c.wear_color),
    'wear_emojis', to_jsonb(coalesce(g.wear_emojis, c.wear_emojis)),
    'appearance_custom', g.appearance_custom,
    'collection_wear_color', c.wear_color,
    'collection_wear_emojis', to_jsonb(c.wear_emojis),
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

-- «Носить» подарок: профиль получает личное оформление этого экземпляра.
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
    'wear_color', coalesce(v_gift.wear_color, v_col.wear_color),
    'wear_emojis', to_jsonb(coalesce(v_gift.wear_emojis, v_col.wear_emojis)),
    'appearance_custom', v_gift.appearance_custom,
    'worn_at', v_row.worn_at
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
    'wear_color', coalesce(g.wear_color, c.wear_color),
    'wear_emojis', to_jsonb(coalesce(g.wear_emojis, c.wear_emojis)),
    'appearance_custom', g.appearance_custom,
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
      'wear_color', coalesce(g.wear_color, c.wear_color),
      'wear_emojis', to_jsonb(coalesce(g.wear_emojis, c.wear_emojis)),
      'appearance_custom', g.appearance_custom,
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

-- Лимитированные подарки любого пользователя (для «Полученных подарков»)
-- с личным оформлением каждого экземпляра.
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
      'wear_color', coalesce(g.wear_color, c.wear_color),
      'wear_emojis', to_jsonb(coalesce(g.wear_emojis, c.wear_emojis)),
      'appearance_custom', g.appearance_custom,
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

/* ==========================================================================
   CUSTOM APPEARANCE (50 KisCoins)
   ========================================================================== */

create or replace function public.customize_kischat_limited_gift(
  p_gift_id uuid,
  p_color text,
  p_emojis text[]
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_fee constant integer := 50;
  v_uid uuid := auth.uid();
  v_gift public.kischat_limited_gifts%rowtype;
  v_col public.kischat_limited_collections%rowtype;
  v_color text;
  v_emojis text[];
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

  v_color := public.kischat_limited_normalize_color(p_color);
  v_emojis := public.kischat_limited_normalize_emojis(p_emojis);
  if cardinality(v_emojis) = 0 then
    raise exception 'Выбери хотя бы один эмодзи для оформления.';
  end if;

  select * into v_gift
    from public.kischat_limited_gifts
   where id = p_gift_id
     for update;
  if not found then
    raise exception 'Подарок не найден.';
  end if;
  if v_gift.owner_id <> v_uid then
    raise exception 'Настроить оформление можно только своего подарка.';
  end if;

  select * into v_col
    from public.kischat_limited_collections
   where id = v_gift.collection_id;

  insert into public.kischat_wallets (user_id, balance, updated_at)
  values (v_uid, 0, now())
  on conflict (user_id) do nothing;

  select balance into v_balance
    from public.kischat_wallets
   where user_id = v_uid
     for update;
  if coalesce(v_balance, 0) < v_fee then
    raise exception 'Недостаточно KisCoins для оформления: нужно %, на балансе %.',
      v_fee, coalesce(v_balance, 0);
  end if;

  update public.kischat_wallets
     set balance = balance - v_fee,
         updated_at = now()
   where user_id = v_uid
   returning balance into v_balance;

  update public.kischat_limited_gifts
     set wear_color = v_color,
         wear_emojis = v_emojis,
         appearance_custom = true
   where id = v_gift.id
   returning * into v_gift;

  v_ledger_id := null;
  foreach v_event in array array[
    'limited_gift_customize', 'limited_gift_appearance', 'gift_customize', 'gift_purchase', 'gift'
  ] loop
    exit when v_ledger_id is not null;
    begin
      insert into public.kischat_coin_ledger
        (user_id, amount_delta, event_type, description, created_by, created_at)
      values
        (v_uid, -v_fee, v_event,
         'Оформление подарка «' || coalesce(v_col.title, 'Подарок') || '» #' ||
         lpad(v_gift.serial_number::text, 3, '0'),
         v_uid, now())
      returning id::text into v_ledger_id;
    exception when others then
      begin
        insert into public.kischat_coin_ledger
          (user_id, amount_delta, event_type, description, created_at)
        values
          (v_uid, -v_fee, v_event,
           'Оформление подарка «' || coalesce(v_col.title, 'Подарок') || '» #' ||
           lpad(v_gift.serial_number::text, 3, '0'),
           now())
        returning id::text into v_ledger_id;
      exception when others then
        v_ledger_id := null;
      end;
    end;
  end loop;
  if v_ledger_id is null then
    raise warning 'customize_kischat_limited_gift: ledger insert skipped for gift %', v_gift.id;
  end if;

  return jsonb_build_object(
    'gift_id', v_gift.id,
    'collection_id', v_gift.collection_id,
    'title', coalesce(v_col.title, ''),
    'serial_number', v_gift.serial_number,
    'serial_label', '#' || lpad(v_gift.serial_number::text, 3, '0'),
    'wear_color', v_gift.wear_color,
    'wear_emojis', to_jsonb(v_gift.wear_emojis),
    'appearance_custom', true,
    'price', v_fee,
    'balance', v_balance
  );
end;
$$;

/* ==========================================================================
   GRANTS
   ========================================================================== */

revoke all on function public.get_kischat_limited_my_gifts(text) from public, anon;
revoke all on function public.get_kischat_limited_gift(uuid) from public, anon;
revoke all on function public.wear_kischat_limited_gift(uuid) from public, anon;
revoke all on function public.get_kischat_limited_profile_appearance(uuid) from public, anon;
revoke all on function public.get_kischat_limited_marketplace(text) from public, anon;
revoke all on function public.get_kischat_limited_user_gifts(uuid, text) from public, anon;
revoke all on function public.customize_kischat_limited_gift(uuid, text, text[]) from public, anon;

grant execute on function public.get_kischat_limited_my_gifts(text) to authenticated;
grant execute on function public.get_kischat_limited_gift(uuid) to authenticated;
grant execute on function public.wear_kischat_limited_gift(uuid) to authenticated;
grant execute on function public.get_kischat_limited_profile_appearance(uuid) to authenticated;
grant execute on function public.get_kischat_limited_marketplace(text) to authenticated;
grant execute on function public.get_kischat_limited_user_gifts(uuid, text) to authenticated;
grant execute on function public.customize_kischat_limited_gift(uuid, text, text[]) to authenticated;
