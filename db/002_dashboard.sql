-- Run once as the database owner, after 001. The dashboard connects as its own role, which can only read.
-- It holds no repo credentials, and owner commands will come through a separate table later.
begin;

create role dashboard nologin;
grant usage on schema public to dashboard;
grant select on check_results, incidents, class_state, settings, audit_log to dashboard;

commit;
