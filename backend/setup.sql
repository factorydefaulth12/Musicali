-- ACOULYS ONE-PASTE BACKEND SETUP
-- Run this entire file once in Supabase SQL Editor.
-- It installs the base schema AND the social publishing migration.
-- Safe to re-run for normal setup updates.

-- MUSICALI backend foundation for Supabase (Postgres + Auth + Storage).
-- Run this in Supabase SQL Editor after creating a project.
create extension if not exists pgcrypto;

-- Keep privileged helper functions outside the exposed Data API schema.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null check (username ~ '^[a-zA-Z0-9_]{3,24}$'),
  display_name text not null default '',
  avatar_path text,
  bio text not null default '' check (char_length(bio) <= 80),
  created_at timestamptz not null default now()
);
alter table public.profiles add column if not exists banner_path text, add column if not exists website_url text, add column if not exists pronouns text not null default '', add column if not exists name_changed_at timestamptz, add column if not exists username_changed_at timestamptz;
alter table public.profiles drop constraint if exists profiles_bio_length_check;
alter table public.profiles add constraint profiles_bio_length_check check (char_length(bio) <= 80);


-- Names are unique without case sensitivity. Blank display names are allowed
-- only for accounts that have not completed onboarding yet.
create unique index if not exists profiles_username_ci_unique
  on public.profiles (lower(btrim(username)));
create unique index if not exists profiles_display_name_ci_unique
  on public.profiles (lower(btrim(display_name)))
  where btrim(display_name) <> '';


create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  caption text not null default '' check (char_length(caption) <= 2200),
  media_path text not null,
  media_type text not null check (media_type in ('image','video','audio')),
  visibility text not null default 'public' check (visibility in ('public','followers','private')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Allow text-only community posts as well as media posts.
-- CREATE TABLE IF NOT EXISTS does not update constraints on an existing project.
alter table public.posts alter column media_path drop not null;
alter table public.posts drop constraint if exists posts_media_type_check;
alter table public.posts add constraint posts_media_type_check
  check (media_type in ('image','video','audio','text'));
create index if not exists posts_created_at_idx on public.posts(created_at desc);
create index if not exists posts_user_created_idx on public.posts(user_id, created_at desc);

create table if not exists public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  following_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  check (follower_id <> following_id)
);
create index if not exists follows_following_idx on public.follows(following_id);

create table if not exists public.likes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1200),
  created_at timestamptz not null default now()
);
create index if not exists comments_post_created_idx on public.comments(post_id, created_at);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  body text not null default '' check (char_length(body) <= 4000),
  media_path text,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (sender_id <> recipient_id),
  check (char_length(body) > 0 or media_path is not null)
);
create index if not exists messages_pair_created_idx on public.messages(sender_id, recipient_id, created_at desc);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  kind text not null check (kind in ('follow','like','comment','message')),
  post_id uuid references public.posts(id) on delete cascade,
  message text not null default '',
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notifications_recipient_created_idx on public.notifications(recipient_id, created_at desc);

-- Automatically create a profile row for each newly registered account.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  base_name text;
begin
  base_name := lower(regexp_replace(coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1), 'creator'), '[^a-zA-Z0-9_]', '', 'g'));
  base_name := left(base_name, 18);
  if length(base_name) < 3 then base_name := 'user' || left(replace(new.id::text, '-', ''), 8); end if;
  insert into public.profiles(id, username, display_name)
  values (new.id, base_name || '_' || left(replace(new.id::text, '-', ''), 4), coalesce(new.raw_user_meta_data->>'display_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.posts enable row level security;
alter table public.follows enable row level security;
alter table public.likes enable row level security;
alter table public.comments enable row level security;
alter table public.messages enable row level security;
alter table public.notifications enable row level security;

drop policy if exists "profiles are viewable by authenticated users" on public.profiles;
create policy "profiles are viewable by authenticated users" on public.profiles for select to authenticated using (true);
drop policy if exists "users create own profile" on public.profiles;
create policy "users create own profile" on public.profiles for insert to authenticated with check (id = (select auth.uid()));
drop policy if exists "users update own profile" on public.profiles;
create policy "users update own profile" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy if exists "posts visible by visibility" on public.posts;
create policy "posts visible by visibility" on public.posts for select to authenticated using (
  user_id = (select auth.uid())
  or visibility = 'public'
  or (visibility = 'followers' and exists (select 1 from public.follows f where f.follower_id = (select auth.uid()) and f.following_id = posts.user_id))
);
drop policy if exists "users create own posts" on public.posts;
create policy "users create own posts" on public.posts for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "users update own posts" on public.posts;
create policy "users update own posts" on public.posts for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "users delete own posts" on public.posts;
create policy "users delete own posts" on public.posts for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists "follows readable by authenticated users" on public.follows;
create policy "follows readable by authenticated users" on public.follows for select to authenticated using (true);
drop policy if exists "users follow as themselves" on public.follows;
create policy "users follow as themselves" on public.follows for insert to authenticated with check (follower_id = (select auth.uid()));
drop policy if exists "users unfollow as themselves" on public.follows;
create policy "users unfollow as themselves" on public.follows for delete to authenticated using (follower_id = (select auth.uid()));

drop policy if exists "likes readable by authenticated users" on public.likes;
create policy "likes readable by authenticated users" on public.likes for select to authenticated using (true);
drop policy if exists "users like as themselves" on public.likes;
create policy "users like as themselves" on public.likes for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "users unlike as themselves" on public.likes;
create policy "users unlike as themselves" on public.likes for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists "comments readable when post is visible" on public.comments;
create policy "comments readable when post is visible" on public.comments for select to authenticated using (
  exists (select 1 from public.posts p where p.id = comments.post_id and (
    p.user_id = (select auth.uid()) or p.visibility = 'public'
    or (p.visibility = 'followers' and exists (select 1 from public.follows f where f.follower_id = (select auth.uid()) and f.following_id = p.user_id))
  ))
);
drop policy if exists "users add own comments" on public.comments;
create policy "users add own comments" on public.comments for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "users delete own comments" on public.comments;
create policy "users delete own comments" on public.comments for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists "messages only visible to participants" on public.messages;
create policy "messages only visible to participants" on public.messages for select to authenticated using (sender_id = (select auth.uid()) or recipient_id = (select auth.uid()));
drop policy if exists "users send as themselves" on public.messages;
create policy "users send as themselves" on public.messages for insert to authenticated with check (
  sender_id = (select auth.uid())
  and recipient_id <> (select auth.uid())
  and (char_length(body) > 0 or media_path is not null)
  and exists (select 1 from public.follows f where f.follower_id = (select auth.uid()) and f.following_id = recipient_id)
  and exists (select 1 from public.follows f where f.follower_id = recipient_id and f.following_id = (select auth.uid()))
);
drop policy if exists "recipients mark messages read" on public.messages;
create policy "recipients mark messages read" on public.messages for update to authenticated using (recipient_id = (select auth.uid())) with check (recipient_id = (select auth.uid()));

drop policy if exists "notifications only visible to recipient" on public.notifications;
create policy "notifications only visible to recipient" on public.notifications for select to authenticated using (recipient_id = (select auth.uid()));
drop policy if exists "recipients mark notifications read" on public.notifications;
create policy "recipients mark notifications read" on public.notifications for update to authenticated using (recipient_id = (select auth.uid())) with check (recipient_id = (select auth.uid()));

-- Private media bucket. Store each user's files under <(select auth.uid())>/filename.
insert into storage.buckets (id, name, public) values ('musicali-media', 'musicali-media', false)
on conflict (id) do nothing;
drop policy if exists "users read media they own" on storage.objects;
create policy "users read media they own" on storage.objects for select to authenticated using (bucket_id = 'musicali-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "users upload media to own folder" on storage.objects;
create policy "users upload media to own folder" on storage.objects for insert to authenticated with check (bucket_id = 'musicali-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "users update media in own folder" on storage.objects;
create policy "users update media in own folder" on storage.objects for update to authenticated using (bucket_id = 'musicali-media' and (storage.foldername(name))[1] = (select auth.uid())::text) with check (bucket_id = 'musicali-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "users delete media in own folder" on storage.objects;
create policy "users delete media in own folder" on storage.objects for delete to authenticated using (bucket_id = 'musicali-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "profile media readable" on storage.objects;
create policy "profile media readable" on storage.objects for select to authenticated using (bucket_id = 'musicali-media' and (storage.foldername(name))[2] = 'profile');
drop policy if exists "friends can read direct message attachments" on storage.objects;
create policy "friends can read direct message attachments" on storage.objects for select to authenticated using (
  bucket_id = 'musicali-media'
  and exists (
    select 1 from public.messages m
    where m.media_path = storage.objects.name
      and (m.sender_id = (select auth.uid()) or m.recipient_id = (select auth.uid()))
  )
);

-- ============================================================
-- SOCIAL FEATURES MIGRATION
-- ============================================================

-- Acoulys social features migration. Run once in Supabase SQL Editor after the base schema.
-- Safe to re-run: constraints, columns, tables, functions and policies are guarded.
alter table public.posts alter column media_path drop not null;
alter table public.posts drop constraint if exists posts_media_type_check;
alter table public.posts add constraint posts_media_type_check check (media_type in ('image','video','audio','text'));
alter table public.posts add column if not exists view_count bigint not null default 0;
alter table public.posts drop constraint if exists posts_caption_check;
alter table public.posts add constraint posts_caption_check check (char_length(caption) <= 12000);

create table if not exists public.post_views (
  post_id uuid not null references public.posts(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (post_id, viewer_id)
);
alter table public.post_views enable row level security;
drop policy if exists "users record own post views" on public.post_views;
create policy "users record own post views" on public.post_views for insert to authenticated with check (viewer_id = (select auth.uid()));
drop policy if exists "view counts are readable" on public.post_views;

create or replace function public.sync_post_view_count()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  update public.posts set view_count = view_count + 1 where id = new.post_id;
  return new;
end;
$$;
drop trigger if exists post_view_count_trigger on public.post_views;
create trigger post_view_count_trigger after insert on public.post_views
for each row execute function public.sync_post_view_count();

create or replace function private.record_post_view(post_uuid uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp
as $
declare
  allowed boolean;
begin
  if (select auth.uid()) is null then raise exception 'Sign in to record a view'; end if;
  select exists (
    select 1 from public.posts p
    where p.id = post_uuid and (
      p.user_id = (select auth.uid()) or p.visibility = 'public'
      or (p.visibility = 'followers' and exists (
        select 1 from public.follows f where f.follower_id = (select auth.uid()) and f.following_id = p.user_id
      ))
    )
  ) into allowed;
  if not allowed then return false; end if;
  insert into public.post_views(post_id, viewer_id) values (post_uuid, (select auth.uid()))
  on conflict (post_id, viewer_id) do nothing;
  return true;
end;
$;
revoke all on function private.record_post_view(uuid) from public, anon;
grant execute on function private.record_post_view(uuid) to authenticated;

-- Public RPC is an invoker wrapper; the privileged implementation stays private.
create or replace function public.record_post_view(post_uuid uuid)
returns boolean language sql security invoker set search_path = public, private, pg_temp
as $ select private.record_post_view(post_uuid); $;
revoke all on function public.record_post_view(uuid) from public, anon;
grant execute on function public.record_post_view(uuid) to authenticated;

-- Trigger-only functions are not public RPC endpoints.
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.sync_post_view_count() from public, anon, authenticated;

-- Allow signed-in viewers to read objects attached to posts they can see.
drop policy if exists "public post media readable" on storage.objects;
create policy "public post media readable" on storage.objects for select to authenticated
using (
  bucket_id = 'musicali-media' and exists (
    select 1 from public.posts p where p.media_path = storage.objects.name and (
      p.user_id = (select auth.uid()) or p.visibility = 'public'
      or (p.visibility = 'followers' and exists (
        select 1 from public.follows f where f.follower_id = (select auth.uid()) and f.following_id = p.user_id
      ))
    )
  )
);


-- Cover foreign-key lookups used by joins and deletes.
create index if not exists comments_user_id_idx on public.comments(user_id);
create index if not exists group_chat_members_user_id_idx on public.group_chat_members(user_id);
create index if not exists group_chat_messages_sender_id_idx on public.group_chat_messages(sender_id);
create index if not exists group_chats_created_by_idx on public.group_chats(created_by);
create index if not exists likes_post_id_idx on public.likes(post_id);
create index if not exists messages_recipient_id_idx on public.messages(recipient_id);
create index if not exists notifications_actor_id_idx on public.notifications(actor_id);
create index if not exists notifications_post_id_idx on public.notifications(post_id);
create index if not exists post_views_viewer_id_idx on public.post_views(viewer_id);

-- Group chats: one group, many members, shared message history.
create table if not exists public.group_chats (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 70),
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.group_chat_members (
  group_id uuid not null references public.group_chats(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create table if not exists public.group_chat_messages (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.group_chats(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists group_chat_messages_group_created_idx on public.group_chat_messages(group_id, created_at);
alter table public.group_chats enable row level security;
alter table public.group_chat_members enable row level security;
alter table public.group_chat_messages enable row level security;
create or replace function private.is_group_chat_member(target_group uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $ select exists (select 1 from public.group_chat_members m where m.group_id = target_group and m.user_id = (select auth.uid())); $;
create or replace function private.is_group_chat_creator(target_group uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $ select exists (select 1 from public.group_chats g where g.id = target_group and g.created_by = (select auth.uid())); $;
revoke all on function private.is_group_chat_member(uuid) from public, anon;
revoke all on function private.is_group_chat_creator(uuid) from public, anon;
grant execute on function private.is_group_chat_member(uuid) to authenticated;
grant execute on function private.is_group_chat_creator(uuid) to authenticated;
drop policy if exists "members can read their group chats" on public.group_chats;
create policy "members can read their group chats" on public.group_chats for select to authenticated using (private.is_group_chat_member(group_chats.id));
drop policy if exists "signed-in users create group chats" on public.group_chats;
create policy "signed-in users create group chats" on public.group_chats for insert to authenticated with check (created_by = (select auth.uid()));
drop policy if exists "members can read group membership" on public.group_chat_members;
create policy "members can read group membership" on public.group_chat_members for select to authenticated using (private.is_group_chat_member(group_chat_members.group_id));
drop policy if exists "group creator adds members" on public.group_chat_members;
create policy "group creator adds members" on public.group_chat_members for insert to authenticated with check (
  private.is_group_chat_creator(group_id)
);
drop policy if exists "members can read group messages" on public.group_chat_messages;
create policy "members can read group messages" on public.group_chat_messages for select to authenticated using (private.is_group_chat_member(group_chat_messages.group_id));
drop policy if exists "members can send group messages" on public.group_chat_messages;
create policy "members can send group messages" on public.group_chat_messages for insert to authenticated with check (
  sender_id = (select auth.uid()) and private.is_group_chat_member(group_chat_messages.group_id)
);


-- Comment replies and like/dislike reactions.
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


-- ============================================================
-- PRODUCTION SOCIAL BACKEND UPGRADE
-- Also maintained separately in backend/social-backend-upgrade.sql.
-- ============================================================

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

drop policy if exists "users send as themselves" on public.messages;
create policy "users send as themselves"
on public.messages for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and recipient_id <> (select auth.uid())
  and (char_length(body) > 0 or media_path is not null)
  and exists (select 1 from public.follows f where f.follower_id = (select auth.uid()) and f.following_id = recipient_id)
  and exists (select 1 from public.follows f where f.follower_id = recipient_id and f.following_id = (select auth.uid()))
);

drop policy if exists "recipients mark messages read" on public.messages;
create policy "recipients mark messages read"
on public.messages for update to authenticated
using (recipient_id = (select auth.uid()))
with check (recipient_id = (select auth.uid()) and sender_id <> recipient_id);
revoke update on public.messages from anon, authenticated;
grant update (read_at) on public.messages to authenticated;

drop policy if exists "recipients mark notifications read" on public.notifications;
create policy "recipients mark notifications read"
on public.notifications for update to authenticated
using (recipient_id = (select auth.uid()))
with check (recipient_id = (select auth.uid()));
revoke update on public.notifications from anon, authenticated;
grant update (read_at) on public.notifications to authenticated;

create or replace function private.create_social_notification()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  target_user uuid;
  actor_user uuid;
  event_kind text;
  event_message text;
  related_post uuid;
begin
  if tg_table_name = 'follows' then
    target_user := new.following_id; actor_user := new.follower_id;
    event_kind := 'follow'; event_message := 'started following you';
  elsif tg_table_name = 'likes' then
    actor_user := new.user_id; related_post := new.post_id;
    select p.user_id into target_user from public.posts p where p.id = new.post_id;
    event_kind := 'like'; event_message := 'liked your post';
  elsif tg_table_name = 'comments' then
    actor_user := new.user_id; related_post := new.post_id;
    select p.user_id into target_user from public.posts p where p.id = new.post_id;
    event_kind := 'comment'; event_message := 'commented on your post';
  elsif tg_table_name = 'messages' then
    target_user := new.recipient_id; actor_user := new.sender_id;
    event_kind := 'message'; event_message := 'sent you a message';
  else
    return new;
  end if;
  if target_user is not null and actor_user is not null and target_user <> actor_user then
    insert into public.notifications(recipient_id, actor_id, kind, post_id, message)
    values (target_user, actor_user, event_kind, related_post, event_message);
  end if;
  return new;
end;
$$;
revoke all on function private.create_social_notification() from public, anon, authenticated;

drop trigger if exists notify_new_follow on public.follows;
create trigger notify_new_follow after insert on public.follows
for each row execute function private.create_social_notification();
drop trigger if exists notify_new_like on public.likes;
create trigger notify_new_like after insert on public.likes
for each row execute function private.create_social_notification();
drop trigger if exists notify_new_comment on public.comments;
create trigger notify_new_comment after insert on public.comments
for each row execute function private.create_social_notification();
drop trigger if exists notify_new_direct_message on public.messages;
create trigger notify_new_direct_message after insert on public.messages
for each row execute function private.create_social_notification();

create index if not exists messages_sender_recipient_created_idx on public.messages(sender_id, recipient_id, created_at desc);
create index if not exists messages_recipient_unread_idx on public.messages(recipient_id, created_at desc) where read_at is null;
create index if not exists notifications_unread_idx on public.notifications(recipient_id, created_at desc) where read_at is null;

update storage.buckets
set file_size_limit = 262144000,
    allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','image/avif',
      'video/mp4','video/quicktime','video/webm','audio/mpeg','audio/mp4','audio/wav','audio/ogg','audio/webm']
where id = 'musicali-media';

do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice 'supabase_realtime publication is not present; skipping realtime table registration';
    return;
  end if;
  foreach t in array array['posts','follows','likes','comments','messages','notifications','group_chats','group_chat_members','group_chat_messages']
  loop
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;
alter table public.messages replica identity full;
alter table public.notifications replica identity full;
alter table public.group_chat_messages replica identity full;
