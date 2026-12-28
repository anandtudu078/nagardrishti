create extension if not exists postgis with schema extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.tickets (
    id uuid primary key default gen_random_uuid(),
    tracking_code text not null unique,
    category text not null check (category in ('pothole', 'garbage', 'streetlight', 'water', 'drainage', 'other')),
    summary text not null,
    ward text not null,
    status text not null default 'pending' check (status in ('pending', 'in_progress', 'escalated', 'resolved')),
    latitude double precision not null check (latitude between -90 and 90),
    longitude double precision not null check (longitude between -180 and 180),
    location extensions.geography(point, 4326) not null,
    photo_url text not null,
    resolution_photo_url text,
    upvote_count integer not null default 0 check (upvote_count >= 0),
    created_at timestamptz not null default now(),
    escalated_at timestamptz,
    resolved_at timestamptz,
    constraint resolved_tickets_require_proof check (status <> 'resolved' or resolution_photo_url is not null)
);

alter table public.tickets alter column ward drop default;

create index if not exists tickets_location_gist_idx on public.tickets using gist (location);
create index if not exists tickets_ward_category_status_idx on public.tickets (ward, category, status);
create index if not exists tickets_created_at_idx on public.tickets (created_at desc);

create table if not exists public.ticket_upvotes (
    id uuid primary key default gen_random_uuid(),
    ticket_id uuid not null references public.tickets(id) on delete cascade,
    voter_key text not null,
    created_at timestamptz not null default now(),
    constraint ticket_upvotes_ticket_voter_unique unique (ticket_id, voter_key)
);

create index if not exists ticket_upvotes_ticket_id_idx on public.ticket_upvotes (ticket_id);

create or replace function public.set_ticket_location()
returns trigger
language plpgsql
set search_path = public, extensions
as $$
begin
    new.location := extensions.st_setsrid(extensions.st_makepoint(new.longitude, new.latitude), 4326)::extensions.geography;
    return new;
end;
$$;

drop trigger if exists tickets_set_location on public.tickets;
create trigger tickets_set_location
before insert or update of latitude, longitude on public.tickets
for each row execute function public.set_ticket_location();

create or replace function public.refresh_ticket_upvote_count()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if tg_op = 'INSERT' then
        update public.tickets set upvote_count = upvote_count + 1 where id = new.ticket_id;
        return new;
    end if;
    update public.tickets set upvote_count = greatest(upvote_count - 1, 0) where id = old.ticket_id;
    return old;
end;
$$;

drop trigger if exists ticket_upvotes_refresh_count on public.ticket_upvotes;
create trigger ticket_upvotes_refresh_count
after insert or delete on public.ticket_upvotes
for each row execute function public.refresh_ticket_upvote_count();

create or replace function public.find_nearby_tickets(
    lat double precision,
    lng double precision,
    radius_m double precision default 50,
    p_category text default null
)
returns table (
    id uuid,
    tracking_code text,
    category text,
    summary text,
    ward text,
    status text,
    latitude double precision,
    longitude double precision,
    photo_url text,
    resolution_photo_url text,
    upvote_count integer,
    created_at timestamptz,
    escalated_at timestamptz,
    resolved_at timestamptz,
    distance_m double precision
)
language sql
stable
set search_path = public, extensions
as $$
    select t.id, t.tracking_code, t.category, t.summary, t.ward, t.status,
           t.latitude, t.longitude, t.photo_url, t.resolution_photo_url,
           t.upvote_count, t.created_at, t.escalated_at, t.resolved_at,
           extensions.st_distance(
               t.location,
               extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326)::extensions.geography
           ) as distance_m
    from public.tickets as t
    where extensions.st_dwithin(
              t.location,
              extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326)::extensions.geography,
              greatest(radius_m, 0)
          )
      and (p_category is null or t.category = p_category)
    order by distance_m asc;
$$;

alter table public.tickets enable row level security;
alter table public.ticket_upvotes enable row level security;