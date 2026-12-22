-- run after test/rls.sql and test/location.sql
\set ON_ERROR_STOP on
set role authenticated;
select t_as('a'); insert into reports(reporter,target,reason) values(auth.uid(),'00000000-0000-0000-0000-00000000000b','x');
select t_as('b'); insert into reports(reporter,target,reason) values(auth.uid(),'00000000-0000-0000-0000-00000000000a','rude');
select t_as('a'); select delete_account();
reset role;
do $$ begin
 assert not exists(select 1 from auth.users where id='00000000-0000-0000-0000-00000000000a'), 'FAIL user stays';
 assert not exists(select 1 from profiles where name='Ada'), 'FAIL profile stays';
 assert (select count(*) from private where id='00000000-0000-0000-0000-00000000000a')=0, 'FAIL private stays';
 assert not exists(select 1 from matches), 'FAIL match stays';
 assert exists(select 1 from reports where reason='rude' and target is null), 'FAIL report lost';
end $$;
update profiles set suspended=true where name='Bola';
set role authenticated; select t_as('b');
do $$ begin perform delete_account(); raise exception 'FAIL suspended delete'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end $$;
reset role; set role anon;
do $$ begin perform delete_account(); raise exception 'FAIL anon'; exception when insufficient_privilege then null; end $$;
reset role;
select 'DELETE CHECKS PASSED';
