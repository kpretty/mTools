/**
 * Curated SQL sample showcasing Spark/Hive/Impala dialect features,
 * >3 SELECT fields with AS Tab alignment, >=3 WHERE conditions, nested subqueries,
 * comments, and multi-statement separation.
 */
export const SAMPLE_WAREHOUSE_SQL = `-- 数仓日活用户与订单汇总（Spark / Hive / Impala 兼容示例）
insert overwrite table \`dw\`.\`user_order_summary\` partition (dt = '\${dt}')
select u.id as user_id, u.name as user_name, u.email as user_email, /* 注册时间 */ u.created_at as create_time, t.tag as user_tag
from \`ods\`.\`users\` u
lateral view outer explode(u.tags) t as tag
where u.status = 1 and u.deleted = 0 and u.dt = '\${hivevar:biz_date}' and u.id in (select o.user_id from \`ods\`.\`orders\` o where o.amount > 100 and o.paid = 1)
distribute by u.id
sort by create_time desc;

-- 精简查询示例（<= 3 字段同行，WHERE 2 条件同行）
select id, name, status from users where status = 1 and deleted = 0;`;
