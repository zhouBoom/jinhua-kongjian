-- Install after schema.sql in the private jinhua schema. Only the backend
-- knows the 256-bit capability. Never put its plaintext in SQL or the app.
begin;
create table if not exists jinhua.sync_state (
  singleton boolean primary key check(singleton), revision bigint not null default 1, digest text not null
);
revoke all on jinhua.sync_state from public, anon, authenticated, service_role;

create or replace function public.jinhua_sync(capability text, base_revision bigint, changes jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, jinhua, pg_temp as $fn$
declare
  tables constant text[] := array['users','sessions','child','family','venue','product','lesson','orders',
    'card','booking','queue','ledger','ticket','message','audit','lead','runtime','invitation',
    'phone_budget','referral_code','referral'];
  rev bigint;
  snapshot jsonb := '{}';
  part jsonb;
  item jsonb;
  tab text;
  pk text;
  cols text;
  affected int;
begin
  if not exists (select 1 from jinhua.sync_state where singleton and
     digest=encode(sha256(convert_to(capability,'UTF8')),'hex')) then
    raise insufficient_privilege using message='Access denied';
  end if;
  select revision into strict rev from jinhua.sync_state where singleton for update;
  if changes is null then
    if rev is distinct from base_revision then
      foreach tab in array tables loop
        execute format('select coalesce(jsonb_agg(t),''[]''::jsonb) from jinhua.%I t',tab) into part;
        snapshot := snapshot || jsonb_build_object(tab,part);
      end loop;
    end if;
    return jsonb_build_object('revision',rev,'snapshot',snapshot);
  end if;
  if base_revision is distinct from rev then
    return jsonb_build_object('conflict',true);
  end if;
  for item in select * from jsonb_array_elements(changes) loop
    tab := item->>'t';
    if tab is null or not (tab = any(tables)) then raise exception 'Unknown relation'; end if;
    if item->>'op' = 'INSERT' then
      execute format('insert into jinhua.%1$I select * from jsonb_populate_record(null::jinhua.%1$I, $1)',tab)
        using item->'val';
    elsif item->>'op' in ('UPDATE','DELETE') then
      select string_agg(format('a.%1$I=b.%1$I',attname),' and ') filter(where attnum=any(indkey)),
             string_agg(format('%1$I=c.%1$I',attname),',') filter(where not attnum=any(indkey))
        into pk, cols from pg_attribute join pg_index on attrelid=indrelid and indisprimary
        where attrelid=format('jinhua.%I',tab)::regclass and attnum>0 and not attisdropped;
      if item->>'op'='DELETE' then
        execute format('delete from jinhua.%1$I a using jsonb_populate_record(null::jinhua.%1$I,$1) b where %2$s',tab,pk)
          using item->'prev';
      else
        execute format('update jinhua.%1$I a set %2$s from jsonb_populate_record(null::jinhua.%1$I,$1) b, jsonb_populate_record(null::jinhua.%1$I,$2) c where %3$s',tab,cols,pk)
          using item->'prev', item->'val';
      end if;
    else raise exception 'Unknown operation';
    end if;
    get diagnostics affected = row_count;
    if affected<>1 then raise exception 'Out of sync'; end if;
  end loop;
  update jinhua.sync_state set revision=revision+1 where singleton returning revision into rev;
  return jsonb_build_object('revision',rev);
end $fn$;
revoke all on function public.jinhua_sync(text,bigint,jsonb) from public;
grant execute on function public.jinhua_sync(text,bigint,jsonb) to anon;
notify pgrst, 'reload schema';
commit;
