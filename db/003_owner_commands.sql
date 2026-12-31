-- Run once as the database owner, after 002, and before deploying the code that reads it.
-- Owner commands from the dashboard. The dashboard can only add them, and only the kinds below.
-- It can stop the system but never restart it: restarting is a change to the kill switch setting,
-- which only the database owner can make.
begin;

-- When the owner last changed a setting. A stop from the dashboard holds until the next change.
alter table settings add column changed_at timestamptz not null default now();
create function settings_changed() returns trigger language plpgsql as $$
begin
  new.changed_at := now();
  return new;
end $$;
create trigger settings_changed before update on settings
  for each row execute function settings_changed();

create table owner_commands (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('stop', 'acknowledge')),
  incident_id bigint references incidents (id),
  issued_at timestamptz not null default now(),
  check ((kind = 'acknowledge') = (incident_id is not null))
);
create index on owner_commands (kind, issued_at desc);

grant select on owner_commands to controller, dashboard;
-- Only these two columns, so the dashboard can't backdate a command.
grant insert (kind, incident_id) on owner_commands to dashboard;

commit;
