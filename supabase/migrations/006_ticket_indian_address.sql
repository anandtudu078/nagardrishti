alter table public.tickets
    add column if not exists district text,
    add column if not exists state text,
    add column if not exists pin_code text;