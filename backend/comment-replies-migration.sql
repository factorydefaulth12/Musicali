-- Comment replies and comment reactions. Safe to re-run.
alter table public.comments add column if not exists parent_comment_id uuid references public.comments(id) on delete cascade;
create index if not exists comments_parent_created_idx on public.comments(parent_comment_id, created_at);
create table if not exists public.comment_reactions (
  user_id uuid not null references public.profiles(id) on delete cascade,
  comment_id uuid not null references public.comments(id) on delete cascade,
  reaction text not null check (reaction in ('like','dislike')),
  created_at timestamptz not null default now(),
  primary key (user_id, comment_id)
);
alter table public.comment_reactions enable row level security;
drop policy if exists "comment reactions readable by signed-in users" on public.comment_reactions;
create policy "comment reactions readable by signed-in users" on public.comment_reactions for select to authenticated using (true);
drop policy if exists "users add own comment reactions" on public.comment_reactions;
create policy "users add own comment reactions" on public.comment_reactions for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "users update own comment reactions" on public.comment_reactions;
create policy "users update own comment reactions" on public.comment_reactions for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "users remove own comment reactions" on public.comment_reactions;
create policy "users remove own comment reactions" on public.comment_reactions for delete to authenticated using (user_id = (select auth.uid()));
