-- Run after schema.sql. Closes concierge, creator posting and payments at the database for the soft launch.
revoke execute on function post_task(text,text,timestamptz,int,uuid), task_action(bigint,text) from authenticated;
revoke insert on posts, panics from authenticated;
-- lets you delete an account when someone asks
alter table messages drop constraint messages_sender_fkey, add constraint messages_sender_fkey foreign key(sender) references profiles on delete cascade;
alter table reports drop constraint reports_reporter_fkey, add constraint reports_reporter_fkey foreign key(reporter) references profiles on delete cascade,
  drop constraint reports_target_fkey, add constraint reports_target_fkey foreign key(target) references profiles on delete cascade;
-- To open everything later:
--   grant execute on function post_task(text,text,timestamptz,int,uuid), task_action(bigint,text) to authenticated;
--   grant insert on posts, panics to authenticated;
