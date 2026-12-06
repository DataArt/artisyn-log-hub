#!/bin/sh
# Resource sampler for a Log Hub host under load (capacity planning). Runs ON the server:
#   ssh user@host 'cat > /tmp/lt-mon.sh' < scripts/load-test/remote-monitor.sh
#   ssh user@host 'sh /tmp/lt-mon.sh' > tmp/load-test/<run>/server.csv
# (Not `sh -s < script`: the `docker exec` calls inside would read the rest of the script as stdin.)
# Prints one CSV line every INTERVAL seconds (default 5) until killed. Needs docker; reads the
# DB name/user from the db container's env. Container names default to the release kit's.
INTERVAL="${INTERVAL:-5}"
APP="${APP_CONTAINER:-artisyn-log-hub}"
DBC="${DB_CONTAINER:-artisyn-log-hub-db}"
DB=$(docker exec "$DBC" printenv POSTGRES_DB)
DBU=$(docker exec "$DBC" printenv POSTGRES_USER)

cpu_snapshot() { awk '/^cpu /{print $2+$3+$4+$6+$7+$8, $5}' /proc/stat; }

echo "time,load1,host_cpu_pct,host_mem_used_mb,host_mem_avail_mb,app_cpu_pct,app_mem_mb,db_cpu_pct,db_mem_mb,temp_c,throttled,queue_pending,queue_oldest_s,queue_failed"
set -- $(cpu_snapshot); PREV_BUSY=$1; PREV_IDLE=$2
while :; do
  sleep "$INTERVAL"
  set -- $(cpu_snapshot); BUSY=$1; IDLE=$2
  DB_=$((BUSY - PREV_BUSY)); DI=$((IDLE - PREV_IDLE)); PREV_BUSY=$BUSY; PREV_IDLE=$IDLE
  HOST_CPU=$(awk -v b="$DB_" -v i="$DI" 'BEGIN{ if (b+i>0) printf "%.1f", 100*b/(b+i); else print 0 }')
  LOAD1=$(cut -d' ' -f1 /proc/loadavg)
  MEM=$(awk '/MemTotal/{t=$2}/MemAvailable/{a=$2}END{printf "%d,%d", (t-a)/1024, a/1024}' /proc/meminfo)
  STATS=$(docker stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}}' "$APP" "$DBC" 2>/dev/null |
    awk '{gsub("%","",$2); m=$3; u=m; gsub(/[0-9.]/,"",u); gsub(/[^0-9.]/,"",m); if (u=="GiB") m*=1024; if (u=="KiB") m/=1024; v[$1]=$2","int(m)} END{print v["'"$APP"'"]","v["'"$DBC"'"]}')
  TEMP=$(awk '{printf "%.1f", $1/1000}' /sys/class/thermal/thermal_zone0/temp 2>/dev/null)
  THR=$(vcgencmd get_throttled 2>/dev/null | cut -d= -f2)
  Q=$(docker exec "$DBC" psql -U "$DBU" -d "$DB" -AtF, -c \
    "select count(*) filter (where status='pending'), coalesce(extract(epoch from now()-min(received_at) filter (where status='pending'))::int,0), count(*) filter (where status='failed') from upload_queue" 2>/dev/null)
  echo "$(date -u +%H:%M:%S),$LOAD1,$HOST_CPU,$MEM,$STATS,$TEMP,$THR,$Q"
done
