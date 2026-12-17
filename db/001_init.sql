-- Run once as the database owner, in one go. The controller connects as a separate, weaker role.
begin;

create table check_results (
  id bigint generated always as identity primary key,
  site text not null,
  check_name text not null,
  cls text not null,
  route text not null,
  status text not null check (status in ('pass', 'fail')),
  reason text not null,
  at timestamptz not null
);
create index on check_results (site, check_name, route, at desc);

create table incidents (
  id bigint generated always as identity primary key,
  fingerprint text not null unique,
  site text not null,
  check_name text not null,
  cls text not null,
  route text not null,
  reason text not null,
  status text not null check (status in ('open', 'closed')),
  opened_at timestamptz not null,
  last_seen_at timestamptz not null,
  closed_at timestamptz,
  times_opened int not null default 1,
  issue_iid int,
  check ((status = 'closed') = (closed_at is not null))
);

create table class_state (
  site text not null,
  cls text not null,
  rung int not null check (rung between 0 and 3),
  primary key (site, cls)
);

create table settings (key text primary key, value text not null);
-- On means no autonomous action. The owner turns it off when ready.
insert into settings values ('kill_switch', 'on');

create table leases (name text primary key, holder text not null, expires_at timestamptz not null);

create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  action text not null,
  site text,
  config_version text,
  detail jsonb not null default '{}'
);

create role controller nologin;
grant usage on schema public to controller;
grant select, insert, delete on check_results to controller;
grant select, insert, update on incidents, leases to controller;
-- Append-only: no update or delete.
grant select, insert on audit_log to controller;
-- The controller can't turn off its own kill switch or raise its own rung.
grant select on settings, class_state to controller;

commit;
