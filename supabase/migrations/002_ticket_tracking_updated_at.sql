alter table public.tickets
    add column if not exists updated_at timestamptz not null default now();

create or replace function public.set_ticket_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

drop trigger if exists tickets_set_updated_at on public.tickets;
create trigger tickets_set_updated_at
before update on public.tickets
for each row execute function public.set_ticket_updated_at();