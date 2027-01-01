-- KisChat Beta 11: кнопка «Купить KisCoins» в разделе KisCoins.
-- Владелец задаёт ссылку в панели владельца; кнопка ведёт на эту ссылку у всех пользователей.
-- Запустить один раз в Supabase SQL Editor (после 005_kischat_coin_keys.sql).

create table if not exists public.kischat_settings (
  key text primary key check (char_length(key) between 1 and 64),
  value text not null default '' check (char_length(value) <= 4096),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

-- Прямого доступа к таблице нет: чтение и запись идут через SECURITY DEFINER функции ниже.
alter table public.kischat_settings enable row level security;
revoke all on public.kischat_settings from public, anon, authenticated;

-- Публичная ссылка магазина. Читать может любой клиент (в т.ч. без входа): значение не секрет.
create or replace function public.get_kischat_coin_buy_link()
returns jsonb
language sql
stable
security definer
set search_path = public, auth
as $$
  select jsonb_build_object(
    'url', coalesce((select value from public.kischat_settings where key = 'coin_buy_url'), ''),
    'updated_at', (select updated_at from public.kischat_settings where key = 'coin_buy_url')
  );
$$;

-- Владелец задаёт или очищает ссылку. Пустая строка — кнопка «Купить KisCoins» скрыта.
create or replace function public.set_kischat_coin_buy_link(p_url text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_url text := btrim(coalesce(p_url, ''));
  v_uid uuid := auth.uid();
  v_updated_at timestamptz := now();
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'kotikbai@timophei.ru' then
    raise exception 'Менять ссылку покупки KisCoins может только владелец KisChat.';
  end if;
  if v_url <> '' then
    if char_length(v_url) > 2048 then
      raise exception 'Ссылка слишком длинная — максимум 2048 символов.';
    end if;
    if v_url !~* '^https?://[^\s]+$' then
      raise exception 'Ссылка должна начинаться с http:// или https:// и не содержать пробелов.';
    end if;
  end if;

  insert into public.kischat_settings (key, value, updated_at, updated_by)
  values ('coin_buy_url', v_url, v_updated_at, v_uid)
  on conflict (key) do update
    set value = excluded.value,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by;

  return jsonb_build_object('url', v_url, 'updated_at', v_updated_at);
end;
$$;

revoke all on function public.get_kischat_coin_buy_link() from public;
revoke all on function public.set_kischat_coin_buy_link(text) from public, anon;

grant execute on function public.get_kischat_coin_buy_link() to anon, authenticated;
grant execute on function public.set_kischat_coin_buy_link(text) to authenticated;
