alter table public.tickets
    add column if not exists department text,
    add column if not exists jurisdiction_label text;

update public.tickets
set department = case category
    when 'pothole' then 'Roads & Infrastructure'
    when 'garbage' then 'Sanitation & Waste Management'
    when 'streetlight' then 'Street Lighting & Electrical'
    when 'water' then 'Water Supply & Utilities'
    when 'drainage' then 'Drainage & Stormwater'
    else 'General Civic Desk'
end
where department is null or department = '';

alter table public.tickets
    alter column department set default 'General Civic Desk',
    alter column department set not null;

do $$
begin
    if not exists (
        select 1
        from pg_constraint
        where conname = 'tickets_department_check'
          and conrelid = 'public.tickets'::regclass
    ) then
        alter table public.tickets
            add constraint tickets_department_check check (department in (
                'Roads & Infrastructure',
                'Sanitation & Waste Management',
                'Street Lighting & Electrical',
                'Water Supply & Utilities',
                'Drainage & Stormwater',
                'General Civic Desk'
            ));
    end if;
end;
$$;

create index if not exists tickets_department_jurisdiction_idx
    on public.tickets (department, jurisdiction_label);

drop function if exists public.find_nearby_tickets(double precision, double precision, double precision, text);

create function public.find_nearby_tickets(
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
    department text,
    jurisdiction_label text,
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
    select t.id, t.tracking_code, t.category, t.summary, t.ward,
           t.department, t.jurisdiction_label, t.status,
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