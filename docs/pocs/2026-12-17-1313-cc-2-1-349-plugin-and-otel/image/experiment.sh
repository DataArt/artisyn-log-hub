#!/bin/sh
# Runs one experiment inside the container. Inputs (mounted by run.js):
#   /seed/credentials.json  — copy of the developer's Claude credentials (read-only)
#   /seed/sample-repo       — sample repo template (read-only)
#   /out                    — results
# Usage: experiment.sh plugin | otel <name> <fault plan> [timeout-seconds]
set -u
mkdir -p "$HOME/.claude"
cp /seed/credentials.json "$HOME/.claude/.credentials.json"
chmod 600 "$HOME/.claude/.credentials.json"
claude --version > /out/claude-version.txt 2>&1

make_repo() {
  rm -rf "$HOME/repo"
  mkdir -p "$HOME/repo/.artisyn"
  cp -r /seed/sample-repo/marketplace "$HOME/repo/.artisyn/marketplace"
  cp -r /seed/sample-repo/claude-config "$HOME/repo/.claude"
  cd "$HOME/repo" && git init -q && git add -A && git -c user.email=t@t -c user.name=t commit -qm init
}

case "$1" in
  plugin)
    make_repo
    cd "$HOME/repo"
    echo "== step 1: fresh clone, no plugin install ==" > /out/plugin.txt
    claude -p "Reply with the single word OK" --max-turns 1 >> /out/plugin.txt 2>&1
    echo "probe lines after step 1: $(cat /out/probe.jsonl 2>/dev/null | wc -l)" >> /out/plugin.txt
    claude plugin list >> /out/plugin.txt 2>&1
    echo "== step 2: marketplace add + plugin install --scope project ==" >> /out/plugin.txt
    claude plugin marketplace add "$HOME/repo/.artisyn/marketplace" >> /out/plugin.txt 2>&1
    claude plugin install probe@probe-mkt --scope project >> /out/plugin.txt 2>&1
    git status --porcelain >> /out/plugin.txt 2>&1
    claude -p "Reply with the single word OK" --max-turns 1 >> /out/plugin.txt 2>&1
    echo "probe lines after step 2: $(cat /out/probe.jsonl 2>/dev/null | wc -l)" >> /out/plugin.txt
    ;;
  plugin-tty)
    make_repo
    printf '{"hasCompletedOnboarding":true,"projects":{"%s":{"hasTrustDialogAccepted":true,"hasCompletedProjectOnboarding":true}}}\n' "$HOME/repo" > "$HOME/.claude.json"
    cd "$HOME/repo"
    echo "== interactive session in a trusted fresh clone (no plugin install) ==" > /out/plugin-tty.txt
    timeout -s INT 60 script -qfc "claude 'Reply with the single word OK'" /out/tty-1.log > /dev/null 2>&1
    echo "probe lines after interactive 1: $(cat /out/probe.jsonl 2>/dev/null | wc -l)" >> /out/plugin-tty.txt
    timeout -s INT 60 script -qfc "claude 'Reply with the single word OK'" /out/tty-2.log > /dev/null 2>&1
    echo "probe lines after interactive 2: $(cat /out/probe.jsonl 2>/dev/null | wc -l)" >> /out/plugin-tty.txt
    claude plugin list 2>&1 | grep -A2 probe >> /out/plugin-tty.txt
    ls "$HOME/.claude/plugins" >> /out/plugin-tty.txt 2>&1
    cat "$HOME/.claude/plugins/known_marketplaces.json" >> /out/plugin-tty.txt 2>&1
    ;;
  otel)
    name="$2"; plan="$3"; limit="${4:-180}"
    node /opt/poc/collector.js &
    FAULT_PLAN="$plan" node /opt/poc/fault-proxy.js &
    sleep 1
    mkdir -p "$HOME/work" && cd "$HOME/work"
    export ANTHROPIC_BASE_URL=http://127.0.0.1:8080
    export CLAUDE_CODE_ENABLE_TELEMETRY=1 OTEL_LOGS_EXPORTER=otlp OTEL_METRICS_EXPORTER=otlp OTEL_TRACES_EXPORTER=otlp
    export CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1 OTEL_EXPORTER_OTLP_PROTOCOL=http/json OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318
    export OTEL_LOG_TOOL_DETAILS=1 OTEL_LOGS_EXPORT_INTERVAL=1000 OTEL_METRIC_EXPORT_INTERVAL=2000 OTEL_TRACES_EXPORT_INTERVAL=1000
    export OUT_NAME="$name"
    timeout -s INT "$limit" claude -p "Write the numbers from 1 to 300 separated by spaces, nothing else." --max-turns 1 > "/out/$name.claude.txt" 2>&1
    echo "exit=$?" >> "/out/$name.claude.txt"
    sleep 5
    ;;
esac
