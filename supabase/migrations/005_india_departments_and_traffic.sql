alter table public.tickets
    drop constraint if exists tickets_category_check,
    drop constraint if exists tickets_department_check;

alter table public.tickets
    add constraint tickets_category_check check (
        category in ('pothole', 'garbage', 'streetlight', 'water', 'drainage', 'traffic', 'other')
    );

update public.tickets
set department = case category
    when 'pothole' then 'PWD / Road Construction Department'
    when 'garbage' then 'Municipal Corporation / Nagar Nigam / Nagar Parishad (Sanitation & Local Roads)'
    when 'streetlight' then 'Electricity Board / DISCOM (Streetlights & Power)'
    when 'water' then 'Water Supply / PHED / Jal Board'
    when 'drainage' then 'Drainage & Sewerage Board'
    when 'traffic' then 'Traffic Police / Transport Department'
    else 'District Collectorate / DC Office (General Grievance)'
end
where department is null
   or department = ''
   or department in (
       'Roads & Infrastructure',
       'Sanitation & Waste Management',
       'Street Lighting & Electrical',
       'Water Supply & Utilities',
       'Drainage & Stormwater',
       'General Civic Desk'
   );

with mapped_contacts as (
    select id,
           jurisdiction_label,
           case lower(btrim(department))
               when 'roads & infrastructure' then 'PWD / Road Construction Department'
               when 'sanitation & waste management' then 'Municipal Corporation / Nagar Nigam / Nagar Parishad (Sanitation & Local Roads)'
               when 'street lighting & electrical' then 'Electricity Board / DISCOM (Streetlights & Power)'
               when 'water supply & utilities' then 'Water Supply / PHED / Jal Board'
               when 'drainage & stormwater' then 'Drainage & Sewerage Board'
               when 'general civic desk' then 'District Collectorate / DC Office (General Grievance)'
           end as new_department
    from public.department_contacts
    where lower(btrim(department)) in (
        'roads & infrastructure',
        'sanitation & waste management',
        'street lighting & electrical',
        'water supply & utilities',
        'drainage & stormwater',
        'general civic desk'
    )
)
update public.department_contacts as contact
set department = mapped.new_department
from mapped_contacts as mapped
where contact.id = mapped.id
  and not exists (
      select 1
      from public.department_contacts as existing
      where existing.id <> mapped.id
        and lower(existing.jurisdiction_label) = lower(mapped.jurisdiction_label)
        and lower(existing.department) = lower(mapped.new_department)
  );

alter table public.tickets
    alter column department set default 'District Collectorate / DC Office (General Grievance)',
    add constraint tickets_department_check check (department in (
        'Municipal Corporation / Nagar Nigam / Nagar Parishad (Sanitation & Local Roads)',
        'PWD / Road Construction Department',
        'Electricity Board / DISCOM (Streetlights & Power)',
        'Water Supply / PHED / Jal Board',
        'Drainage & Sewerage Board',
        'Traffic Police / Transport Department',
        'District Collectorate / DC Office (General Grievance)'
    ));