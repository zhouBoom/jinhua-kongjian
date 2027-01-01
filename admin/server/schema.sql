CREATE TABLE IF NOT EXISTS users (
 id serial PRIMARY KEY, name text NOT NULL, role text CHECK(role in('student','coach','admin','desk')) NOT NULL,
 openid text, login text UNIQUE, password text, active boolean default true, unique(role,openid)
);
CREATE TABLE IF NOT EXISTS sessions(token text PRIMARY KEY, uid int REFERENCES users, expires timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS child(
 id serial PRIMARY KEY, name text NOT NULL, age int check(age between 3 and 18), level text NOT NULL, limited timestamptz);
CREATE TABLE IF NOT EXISTS family(uid int REFERENCES users, kid int REFERENCES child, PRIMARY KEY(uid,kid));
CREATE TABLE IF NOT EXISTS venue(id text PRIMARY KEY, address text DEFAULT '', phone text DEFAULT '', guide text DEFAULT '');
CREATE TABLE IF NOT EXISTS product(id text PRIMARY KEY,name text NOT NULL,price int CHECK(price>0),u int,w int,days int,enabled boolean DEFAULT true);
INSERT INTO product VALUES ('week','新人周卡',12900,2,0,7,true),('light','轻享月卡',29900,4,1,30,true),('plus','成长月卡',39900,6,2,30,true),('season','续费季卡',109900,18,6,0,true) ON CONFLICT DO NOTHING;
INSERT INTO product VALUES ('gift','推荐赠课',NULL,0,1,30,false) ON CONFLICT DO NOTHING;
INSERT INTO venue(id) VALUES('新馆'),('老馆') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS lesson(
 id serial PRIMARY KEY, gym text REFERENCES venue NOT NULL, coach int REFERENCES users NOT NULL,
 starts timestamptz NOT NULL, duration int check(duration in (60,90)) NOT NULL,
 level text NOT NULL, topic text NOT NULL, zone text NOT NULL, cap int CHECK(cap BETWEEN 1 and 8) NOT NULL,
 state text DEFAULT 'open' CHECK(state in ('open','closed','stopped')), checked boolean DEFAULT false,
 weekday boolean NOT NULL, trial boolean DEFAULT false
);
CREATE TABLE IF NOT EXISTS orders(
 id serial PRIMARY KEY, kid int REFERENCES child NOT NULL, sku text REFERENCES product NOT NULL, gym text REFERENCES venue NOT NULL,
 cents int NOT NULL CHECK(cents>0), created timestamptz NOT NULL, status text NOT NULL, ref text UNIQUE);
CREATE TABLE IF NOT EXISTS card(
 id serial PRIMARY KEY, kid int REFERENCES child NOT NULL, sku text REFERENCES product NOT NULL, oid int UNIQUE REFERENCES orders,
 begins date NOT NULL, ends date NOT NULL, u int NOT NULL CHECK(u>=0), w int NOT NULL CHECK(w>=0), pause_start date,pause_end date,
 shifted boolean DEFAULT false, CHECK(ends>=begins), unique(id,kid));
CREATE UNIQUE INDEX IF NOT EXISTS first_week ON card(kid) WHERE sku='week';
CREATE TABLE IF NOT EXISTS booking(
 id serial PRIMARY KEY, kid int REFERENCES child NOT NULL, lid int REFERENCES lesson NOT NULL, cid int NOT NULL,
 kind text CHECK(kind in('u','w')) NOT NULL,day date NOT NULL,
 state text NOT NULL DEFAULT 'booked' CHECK(state in ('booked','attended','missed','cancelled','late','filled','excused','stopped','paused')),
 created timestamptz NOT NULL, checked boolean DEFAULT false, comment text DEFAULT '', published boolean DEFAULT false,
 FOREIGN KEY(cid,kid) REFERENCES card(id,kid));
CREATE UNIQUE INDEX IF NOT EXISTS once_daily ON booking(kid,day) WHERE state IN ('booked','attended','missed');
CREATE INDEX IF NOT EXISTS class_list ON booking(lid,state);
CREATE INDEX IF NOT EXISTS schedule ON lesson(starts);
CREATE TABLE IF NOT EXISTS queue(
 id serial PRIMARY KEY, kid int REFERENCES child NOT NULL,lid int REFERENCES lesson NOT NULL,
 until_at timestamptz, UNIQUE(kid,lid));
CREATE TABLE IF NOT EXISTS ledger(
 id serial PRIMARY KEY,cid int REFERENCES card NOT NULL,bid int REFERENCES booking,
 op text NOT NULL,du int NOT NULL,dw int NOT NULL,created timestamptz NOT NULL,unique(bid,op));
CREATE TABLE IF NOT EXISTS ticket(
 id serial PRIMARY KEY,uid int REFERENCES users NOT NULL, kid int REFERENCES child,kind text NOT NULL, memo text NOT NULL,created timestamptz NOT NULL,
 bid int REFERENCES booking,cid int REFERENCES card, days int, status text DEFAULT '待处理',reply text DEFAULT '', reviewer int REFERENCES users);
CREATE TABLE IF NOT EXISTS message(
 id serial PRIMARY KEY,kid int REFERENCES child NOT NULL,body text NOT NULL,created timestamptz NOT NULL,seen boolean DEFAULT false, dedup text UNIQUE);
CREATE TABLE IF NOT EXISTS audit(
 id serial PRIMARY KEY, uid int REFERENCES users NOT NULL, request text NOT NULL, action text NOT NULL,
 target jsonb, result jsonb,created timestamptz NOT NULL,unique(uid,request));
CREATE TABLE IF NOT EXISTS lead(id serial PRIMARY KEY,source text NOT NULL, memo text NOT NULL,stage text default '咨询',created timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS runtime(id int PRIMARY KEY, clock timestamptz);

CREATE TABLE IF NOT EXISTS invitation(
 digest text PRIMARY KEY, role text NOT NULL CHECK(role in ('student','coach')),
 kid int REFERENCES child, coach int REFERENCES users, created_by int REFERENCES users NOT NULL,
 expires timestamptz NOT NULL, used timestamptz,
 CHECK((role='student' and kid is not null and coach is null) or
       (role='coach' and coach is not null and kid is null)));

ALTER TABLE users ADD COLUMN IF NOT EXISTS coach_phone_key text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_tail text;
CREATE UNIQUE INDEX IF NOT EXISTS coach_phone_unique ON users(coach_phone_key) WHERE role='coach';
CREATE TABLE IF NOT EXISTS phone_budget(id int primary key check(id=1), used int not null default 0);
INSERT INTO phone_budget(id) VALUES (1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS referral_code(
 code text primary key, uid int not null references users, kid int not null references child,
 unique(uid,kid), foreign key(uid,kid) references family(uid,kid));
CREATE TABLE IF NOT EXISTS referral(
 visitor text primary key, code text not null references referral_code, created timestamptz not null default now(),
 guardian int unique references users, kid int unique references child,
 status text not null default '待绑定', rewarded date, gift int unique references card);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS visitor text;
ALTER TABLE lesson ADD COLUMN IF NOT EXISTS guest_open boolean NOT NULL DEFAULT false;
ALTER TABLE lead ADD COLUMN IF NOT EXISTS visitor text;
ALTER TABLE lead ADD COLUMN IF NOT EXISTS trial_lid int REFERENCES lesson(id);
ALTER TABLE lead ADD COLUMN IF NOT EXISTS mobile text;
ALTER TABLE venue ADD COLUMN IF NOT EXISTS latitude double precision;
ALTER TABLE venue ADD COLUMN IF NOT EXISTS longitude double precision;
CREATE INDEX IF NOT EXISTS lead_trial ON lead(trial_lid,stage);
CREATE INDEX IF NOT EXISTS lead_visitor ON lead(visitor,created);
ALTER TABLE child ADD COLUMN IF NOT EXISTS guardian_phone_key text;
ALTER TABLE child ADD COLUMN IF NOT EXISTS guardian_tail text;
ALTER TABLE child ADD COLUMN IF NOT EXISTS guardian_uid int REFERENCES users;
ALTER TABLE family ADD COLUMN IF NOT EXISTS revoked boolean;
CREATE INDEX IF NOT EXISTS guardian_lookup ON child(guardian_phone_key) WHERE guardian_phone_key IS NOT NULL;

-- Preserve the offer accepted at purchase when the catalog changes.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS offer jsonb;
ALTER TABLE card ADD COLUMN IF NOT EXISTS issued_name text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS enroll_key text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS enroll_tail text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS enroll_uid int REFERENCES users;
ALTER TABLE lead ADD COLUMN IF NOT EXISTS kid int REFERENCES child;
CREATE INDEX IF NOT EXISTS lead_kid ON lead(kid) WHERE kid IS NOT NULL;
