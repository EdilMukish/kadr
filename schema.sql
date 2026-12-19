-- Вставь целиком в Supabase → SQL Editor → Run.
-- После этого так же выполни migrations/002_members.sql (участники и лимиты).

create table if not exists public.videos (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  mode        text not null,             -- image | idea
  prompt      text,
  model       text,
  duration    int,
  aspect      text,
  image_url   text,
  job_id      text,
  status      text not null default 'pending',
  video_url   text,
  cost        numeric,
  error       text
);

-- Доступ только с сервера (секретный ключ), из браузера напрямую нельзя.
alter table public.videos enable row level security;

-- Новые проекты Supabase не дают серверной роли доступ к таблице сами.
grant usage on schema public to service_role;
grant all on table public.videos to service_role;

-- Хранилище для фото и готовых видео.
insert into storage.buckets (id, name, public)
values ('media', 'media', true)
on conflict (id) do nothing;
