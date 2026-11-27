-- Musicali friends, group chats, and Discord-style communities.
-- Applied to Supabase project iiw cpshtdjanyiixosle (project ref: iiwcpshtdjanyiixosle).
-- Keep this migration in source control for reproducible environments.

create or replace function private.are_friends(a uuid,b uuid)
returns boolean language sql stable security invoker
set search_path=pg_catalog,public
as $$
 select a is not null and b is not null and a<>b
 and exists(select 1 from public.follows where follower_id=a and following_id=b)
 and exists(select 1 from public.follows where follower_id=b and following_id=a);
$$;
revoke all on function private.are_friends(uuid,uuid) from public,anon;
grant execute on function private.are_friends(uuid,uuid) to authenticated;

drop policy if exists "users send as themselves" on public.messages;
create policy "friends can send direct messages" on public.messages
for insert to authenticated with check (
 sender_id=(select auth.uid()) and recipient_id<>(select auth.uid())
 and (char_length(body)>0 or media_path is not null)
 and private.are_friends(sender_id,recipient_id)
);

create or replace function public.create_group_chat(p_name text,p_member_ids uuid[])
returns uuid language plpgsql security definer
set search_path=pg_catalog,public,private
as $$
declare v_user uuid:=auth.uid(); v_group uuid; v_members uuid[]; v_count integer; v_member uuid;
begin
 if v_user is null then raise exception 'Sign in to create a group chat.'; end if;
 if p_name is null or char_length(btrim(p_name)) not between 1 and 70 then raise exception 'Group names must contain 1 to 70 characters.'; end if;
 select array_agg(distinct x) into v_members from unnest(coalesce(p_member_ids,array[]::uuid[])||array[v_user]) x;
 v_count:=coalesce(cardinality(v_members),0);
 if v_count<3 then raise exception 'A group chat needs at least 3 people, including you.'; end if;
 if v_count>30 then raise exception 'A group chat can have at most 30 people.'; end if;
 foreach v_member in array v_members loop
  if v_member<>v_user and not private.are_friends(v_user,v_member) then
   raise exception 'Group chats can only include your friends. Make sure you follow each other.';
  end if;
 end loop;
 insert into public.group_chats(name,created_by) values(btrim(p_name),v_user) returning id into v_group;
 insert into public.group_chat_members(group_id,user_id) select v_group,unnest(v_members);
 return v_group;
end;
$$;
revoke all on function public.create_group_chat(text,uuid[]) from public,anon;
grant execute on function public.create_group_chat(text,uuid[]) to authenticated;
drop policy if exists "group creator adds members" on public.group_chat_members;
drop policy if exists "signed-in users create group chats" on public.group_chats;
revoke insert on public.group_chats from anon,authenticated;

create or replace function private.enforce_group_chat_member_limit()
returns trigger language plpgsql set search_path=pg_catalog,public
as $$
begin
 if (select count(*) from public.group_chat_members where group_id=new.group_id)>30 then
  raise exception 'A group chat can have at most 30 people.';
 end if;
 return new;
end;
$$;
drop trigger if exists group_chat_member_limit on public.group_chat_members;
create trigger group_chat_member_limit after insert on public.group_chat_members
for each row execute function private.enforce_group_chat_member_limit();

create table if not exists public.communities(
 id uuid primary key default gen_random_uuid(),
 name text not null check(char_length(btrim(name)) between 2 and 60),
 slug text not null unique check(slug~'^[a-z0-9][a-z0-9-]{1,39}$'),
 description text not null default '' check(char_length(description)<=500),
 icon_path text, owner_id uuid not null references public.profiles(id) on delete cascade,
 is_public boolean not null default true, created_at timestamptz not null default now()
);
create table if not exists public.community_members(
 community_id uuid not null references public.communities(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 role text not null default 'member' check(role in('owner','admin','moderator','member')),
 joined_at timestamptz not null default now(), primary key(community_id,user_id)
);
create table if not exists public.community_channels(
 id uuid primary key default gen_random_uuid(),
 community_id uuid not null references public.communities(id) on delete cascade,
 name text not null check(name~'^[a-z0-9][a-z0-9-]{1,39}$'),
 description text not null default '' check(char_length(description)<=240),
 channel_type text not null default 'text' check(channel_type in('text','announcement')),
 position integer not null default 0, created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(), unique(community_id,name)
);
create table if not exists public.community_messages(
 id uuid primary key default gen_random_uuid(),
 channel_id uuid not null references public.community_channels(id) on delete cascade,
 sender_id uuid not null references public.profiles(id) on delete cascade,
 body text not null check(char_length(btrim(body)) between 1 and 4000),
 created_at timestamptz not null default now(), edited_at timestamptz
);
create index if not exists community_members_user_idx on public.community_members(user_id,joined_at desc);
create index if not exists community_channels_community_idx on public.community_channels(community_id,position);
create index if not exists community_messages_channel_created_idx on public.community_messages(channel_id,created_at desc);

alter table public.communities enable row level security;
alter table public.community_members enable row level security;
alter table public.community_channels enable row level security;
alter table public.community_messages enable row level security;

create or replace function private.is_community_member(p_community uuid)
returns boolean language sql stable security definer set search_path=pg_catalog,public
as $$ select exists(select 1 from public.community_members m where m.community_id=p_community and m.user_id=(select auth.uid())); $$;
create or replace function private.community_role(p_community uuid)
returns text language sql stable security definer set search_path=pg_catalog,public
as $$ select m.role from public.community_members m where m.community_id=p_community and m.user_id=(select auth.uid()) limit 1; $$;
revoke all on function private.is_community_member(uuid),private.community_role(uuid) from public,anon;
grant execute on function private.is_community_member(uuid),private.community_role(uuid) to authenticated;

drop policy if exists "public communities are discoverable" on public.communities;
create policy "public communities are discoverable" on public.communities for select to authenticated using(is_public or private.is_community_member(id));
create policy "community owners create communities" on public.communities for insert to authenticated with check(owner_id=(select auth.uid()));
create policy "community admins update communities" on public.communities for update to authenticated using(private.community_role(id) in('owner','admin')) with check(private.community_role(id) in('owner','admin'));

create policy "memberships visible to community members" on public.community_members for select to authenticated using(private.is_community_member(community_id));
create policy "users can join public communities" on public.community_members for insert to authenticated with check(user_id=(select auth.uid()) and role='member' and exists(select 1 from public.communities c where c.id=community_id and c.is_public));
create policy "members can leave communities" on public.community_members for delete to authenticated using(user_id=(select auth.uid()) and role<>'owner');
create policy "admins manage community members" on public.community_members for update to authenticated using(private.community_role(community_id) in('owner','admin')) with check(private.community_role(community_id) in('owner','admin'));

create policy "community channels visible to members" on public.community_channels for select to authenticated using(private.is_community_member(community_id));
create policy "community admins create channels" on public.community_channels for insert to authenticated with check(created_by=(select auth.uid()) and private.community_role(community_id) in('owner','admin','moderator'));
create policy "community admins update channels" on public.community_channels for update to authenticated using(private.community_role(community_id) in('owner','admin','moderator')) with check(private.community_role(community_id) in('owner','admin','moderator'));
create policy "community admins delete channels" on public.community_channels for delete to authenticated using(private.community_role(community_id) in('owner','admin'));

create policy "community messages visible to members" on public.community_messages for select to authenticated using(exists(select 1 from public.community_channels c where c.id=channel_id and private.is_community_member(c.community_id)));
create policy "members send community messages" on public.community_messages for insert to authenticated with check(sender_id=(select auth.uid()) and exists(select 1 from public.community_channels c where c.id=channel_id and private.is_community_member(c.community_id)));
create policy "authors and moderators edit community messages" on public.community_messages for update to authenticated using(sender_id=(select auth.uid()) or exists(select 1 from public.community_channels c where c.id=channel_id and private.community_role(c.community_id) in('owner','admin','moderator'))) with check(sender_id=(select auth.uid()) or exists(select 1 from public.community_channels c where c.id=channel_id and private.community_role(c.community_id) in('owner','admin','moderator')));
create policy "authors and moderators delete community messages" on public.community_messages for delete to authenticated using(sender_id=(select auth.uid()) or exists(select 1 from public.community_channels c where c.id=channel_id and private.community_role(c.community_id) in('owner','admin','moderator')));

create or replace function public.create_community(p_name text,p_slug text,p_description text default '',p_is_public boolean default true)
returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_user uuid:=auth.uid(); v_id uuid;
begin
 if v_user is null then raise exception 'Sign in to create a community.'; end if;
 if p_name is null or char_length(btrim(p_name)) not between 2 and 60 then raise exception 'Community names must contain 2 to 60 characters.'; end if;
 if p_slug is null or p_slug !~ '^[a-z0-9][a-z0-9-]{1,39}$' then raise exception 'Use a 2-40 character lowercase community link.'; end if;
 insert into public.communities(name,slug,description,owner_id,is_public) values(btrim(p_name),p_slug,btrim(coalesce(p_description,'')),v_user,coalesce(p_is_public,true)) returning id into v_id;
 insert into public.community_members(community_id,user_id,role) values(v_id,v_user,'owner');
 insert into public.community_channels(community_id,name,description,channel_type,position,created_by) values
 (v_id,'general','Everyday conversation','text',0,v_user),(v_id,'announcements','News and updates','announcement',1,v_user);
 return v_id;
end;
$$;
revoke all on function public.create_community(text,text,text,boolean) from public,anon;
grant execute on function public.create_community(text,text,text,boolean) to authenticated;

create or replace function public.join_community(p_community uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $$
begin
 if auth.uid() is null then raise exception 'Sign in to join a community.'; end if;
 if not exists(select 1 from public.communities c where c.id=p_community and c.is_public) then raise exception 'This community is private or unavailable.'; end if;
 insert into public.community_members(community_id,user_id,role) values(p_community,auth.uid(),'member') on conflict do nothing;
end;
$$;
revoke all on function public.join_community(uuid) from public,anon;
grant execute on function public.join_community(uuid) to authenticated;

create or replace function private.prevent_community_message_identity_changes()
returns trigger language plpgsql set search_path=pg_catalog,public
as $$
begin
 if new.sender_id<>old.sender_id or new.channel_id<>old.channel_id then raise exception 'A community message cannot be reassigned to another author or channel.'; end if;
 new.edited_at:=now(); return new;
end;
$$;
drop trigger if exists community_message_identity_guard on public.community_messages;
create trigger community_message_identity_guard before update on public.community_messages for each row execute function private.prevent_community_message_identity_changes();
revoke all on function private.prevent_community_message_identity_changes() from public,anon,authenticated;

do $$
declare t text;
begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') then
  foreach t in array array['communities','community_members','community_channels','community_messages'] loop
   if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
    execute format('alter publication supabase_realtime add table public.%I',t);
   end if;
  end loop;
 end if;
end $$;
alter table public.community_messages replica identity full;
