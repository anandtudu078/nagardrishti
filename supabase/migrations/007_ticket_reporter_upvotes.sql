alter table public.tickets
    add column if not exists upvotes integer not null default 0 check (upvotes >= 0),
    add column if not exists reporter_email text;

update public.tickets
set upvotes = upvote_count
where upvotes = 0 and upvote_count > 0;

create or replace function public.refresh_ticket_upvote_count()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if tg_op = 'INSERT' then
        update public.tickets
        set upvote_count = upvote_count + 1,
            upvotes = upvotes + 1
        where id = new.ticket_id;
        return new;
    end if;
    update public.tickets
    set upvote_count = greatest(upvote_count - 1, 0),
        upvotes = greatest(upvotes - 1, 0)
    where id = old.ticket_id;
    return old;
end;
$$;

create or replace function public.increment_ticket_upvotes(p_tracking_code text)
returns table (tracking_code text, upvotes integer)
language plpgsql
security invoker
set search_path = public
as $$
begin
    return query
    update public.tickets as ticket
    set upvotes = ticket.upvotes + 1,
        upvote_count = ticket.upvote_count + 1
    where lower(ticket.tracking_code) = lower(trim(p_tracking_code))
    returning ticket.tracking_code, ticket.upvotes;
end;
$$;

revoke all on function public.increment_ticket_upvotes(text) from public;
grant execute on function public.increment_ticket_upvotes(text) to service_role;