-- Lecture seule. Inventaire des installations synthétiques du staging.
select user_id, app_id, count(*) as installations, max(last_seen_at) as last_seen
from anychess_sync.installations
group by user_id, app_id
order by user_id, app_id;
