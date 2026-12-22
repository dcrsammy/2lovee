-- run after test/rls.sql (users a and b are verified there)
\set ON_ERROR_STOP on
set role authenticated;
select t_as('a'); select set_location(7.6256,5.2209);   -- Ado Ekiti
do $$ begin assert (select count(*) from distances())=1, 'FAIL own row only'; end $$;
select t_as('b'); select set_location(7.7983,5.5145);   -- Ikole
do $$ begin assert (select km from distances() where id<>auth.uid()) between 33 and 42, 'FAIL distance'; end $$;
do $$ begin perform * from locations; raise exception 'FAIL reads positions'; exception when insufficient_privilege then null; end $$;
select set_location(6.5,3.4);
do $$ begin assert (select km from distances() where id<>auth.uid()) < 50, 'FAIL moved twice in 10 minutes'; end $$;
select set_location(null,null);
do $$ begin assert (select count(*) from distances())=0, 'FAIL off'; end $$;
select t_as('a'); do $$ begin assert (select count(*) from distances())=1, 'FAIL hidden user visible'; end $$;
select t_as('b'); select set_location(7.7983,5.5145);
insert into blocks values(auth.uid(),'00000000-0000-0000-0000-00000000000a');
do $$ begin assert (select count(*) from distances())=1, 'FAIL blocked'; end $$;
reset role; set role anon;
do $$ begin perform distances(); raise exception 'FAIL anon'; exception when insufficient_privilege then null; end $$;
reset role;
select 'LOCATION CHECKS PASSED';
