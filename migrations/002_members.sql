-- Кадр: участники с личными кодами и лимитами трат.
-- Вставь целиком в Supabase → SQL Editor → Run. Повторный запуск ничего не ломает.

create table if not exists public.members (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  name        text not null,
  code_hash   text not null unique,      -- код хранится только как хэш
  limit_usd   numeric not null default 2,
  spent_usd   numeric not null default 0,
  active      boolean not null default true
);
alter table public.members enable row level security;

alter table public.videos add column if not exists member_id uuid references public.members(id) on delete set null;
alter table public.videos add column if not exists estimate numeric;
create index if not exists videos_member_idx on public.videos (member_id, created_at desc);

-- Резерв денег под генерацию: пройдёт, только если хватает лимита.
create or replace function public.kadr_reserve(p_member uuid, p_amount numeric)
returns boolean language sql as $$
  with u as (
    update public.members
       set spent_usd = spent_usd + p_amount
     where id = p_member and active and spent_usd + p_amount <= limit_usd
    returning 1
  )
  select exists (select 1 from u);
$$;

-- Поправка после генерации: точная цена вместо примерной или возврат при ошибке.
create or replace function public.kadr_add_spent(p_member uuid, p_delta numeric)
returns numeric language sql as $$
  update public.members set spent_usd = greatest(0, spent_usd + p_delta)
   where id = p_member
  returning spent_usd;
$$;

-- Вызывать эти функции может только сервер приложения.
revoke all on function public.kadr_reserve(uuid, numeric) from public, anon, authenticated;
revoke all on function public.kadr_add_spent(uuid, numeric) from public, anon, authenticated;
grant execute on function public.kadr_reserve(uuid, numeric) to service_role;
grant execute on function public.kadr_add_spent(uuid, numeric) to service_role;

grant usage on schema public to service_role;
grant all on table public.members to service_role;
grant all on table public.videos to service_role;
