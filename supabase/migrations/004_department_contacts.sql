create table if not exists public.department_contacts (
    id uuid primary key default gen_random_uuid(),
    jurisdiction_label text not null,
    department text not null,
    contact_email text not null check (length(trim(contact_email)) > 3),
    created_at timestamptz not null default now()
);

create unique index if not exists department_contacts_jurisdiction_department_idx
    on public.department_contacts (lower(jurisdiction_label), lower(department));

alter table public.department_contacts enable row level security;