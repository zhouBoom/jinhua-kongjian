INSERT INTO runtime VALUES(1,'2027-03-10 14:00+08');
INSERT INTO users(name,role) VALUES ('林家长','student'),('陈教练','coach'),('李教练','coach'),('马教练','coach'),('周教练','coach'),('杨教练','coach'),('馆长','admin'),('徐家长','student'),('前台','desk');
INSERT INTO child(name,age,level)
 SELECT '小队员'||i,7,'基础' FROM generate_series(1,6)i;
INSERT INTO child(name,age,level) VALUES ('林小宇',7,'基础'),('林小满',5,'启蒙'),('徐一',7,'基础');
INSERT INTO family VALUES (1,7),(1,8),(8,9);
INSERT INTO child(name,age,level)
 SELECT n,7,'基础' FROM unnest(array['高飞','马晨曦','苏沐阳','陈阳','王昕'])n;
INSERT INTO orders(kid,sku,gym,cents,created,status,ref)
 SELECT id,'plus','新馆',39900,'2027-03-02 10:00+08','模拟已付','seed-'||id FROM child WHERE id<>8;
INSERT INTO card(kid,sku,oid,begins,ends,u,w) SELECT kid,sku,id,'2027-03-02','2027-03-31',6,2 FROM orders;
INSERT INTO ledger(cid,op,du,dw,created) SELECT id,'开卡',6,2,'2027-03-02 10:00+08' FROM card;
INSERT INTO lesson(gym,coach,starts,duration,level,topic,zone,cap,weekday,trial)
 SELECT gym,coach,(date '2027-03-10'+d+CASE WHEN wk THEN t ELSE daytime END) AT TIME ZONE 'Asia/Shanghai',
 CASE WHEN NOT wk AND gym='老馆' THEN 90 ELSE 60 END,lvl,topic,zone,cap,wk AND gym='新馆',gym='新馆'
 FROM (SELECT i d,extract(isodow from date '2027-03-10'+i) BETWEEN 2 AND 5 wk FROM generate_series(0,13)i WHERE i NOT IN (5,12))days,
 (VALUES(1,'新馆',2,time '17:30',time '09:30','基础','路线记忆','蓝线区',6),
 (2,'新馆',2,'18:40','10:50','基础','路线记忆','蓝线区',6),
 (3,'新馆',3,'17:30','09:30','启蒙','平衡探索','软垫区',5),
 (4,'新馆',3,'18:40','10:50','启蒙','方向感知','软垫区',5),
 (5,'新馆',4,'18:40','10:50','进阶','障碍衔接','跳箱区',5),
 (6,'老馆',5,'17:30','09:30','基础','跨越练习','蓝线区',8),
 (7,'老馆',6,'18:40','11:10','启蒙','平衡探索','软垫区',8),
 (8,'新馆',2,'14:30','14:30','基础','节奏控制','蓝线区',6),
 (9,'新馆',3,'16:00','16:00','启蒙','平衡探索','软垫区',5))c(idx,gym,coach,t,daytime,lvl,topic,zone,cap)
 WHERE NOT wk OR idx<=7 ORDER BY d,idx;
INSERT INTO booking(kid,lid,cid,kind,day,created) SELECT kid,CASE WHEN kid<7 THEN 1 ELSE 2 END,id,'w','2027-03-10','2027-03-09 10:00+08' FROM card WHERE kid<7 OR kid>=10;
UPDATE card SET w=w-1 WHERE kid<7 OR kid>=10;
INSERT INTO ledger(cid,bid,op,du,dw,created) SELECT cid,id,'冻结',0,-1,created FROM booking;
INSERT INTO lead(source,memo,stage,created) VALUES ('到店','希望周末上课','已预约','2027-03-09 11:00+08'),('家长介绍','咨询启蒙班','咨询','2027-03-10 10:20+08'),('短视频','了解基础班分级','已到馆','2027-03-09 16:20+08');
