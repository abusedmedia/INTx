#!/usr/bin/env bash
# Delete test rows from the intx D1 database.
# People, groups, settings, sessions, and plugin tools stay.

set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

remote=0
yes=0
dry_run=0
selected=" "

usage() {
  cat <<'EOF'
Usage: scripts/reset-data.sh [--remote] [--yes] [--dry-run] <kind>...

Delete every row of the named kinds from the intx D1 database.

  agents      Agents, their chats, runs, triggers, tool choices, and stored JSON
  apps        Apps, their chats, versions, choices, opens, and stored JSON
  tools       Tools written in Tools, their chats, triggers, calls, and choices that name them
  workflows   Workflows, their chats, triggers, jobs, and agent or app choices that name them
  tables      Stored JSON for apps and agents
  all         All five kinds

People, groups, settings, sessions, and plugin tools stay.
Plugin folders under src/tools are not removed.

The local database is used unless --remote is set.
--remote asks for confirmation unless --yes is also set.
--dry-run prints the counts and the SQL, and does not delete.

  npm run db:reset -- agents apps
  npm run db:reset -- --dry-run tools tables
  npm run db:reset -- --remote --yes agents
  npm run db:reset -- workflows
EOF
}

has() {
  case "$selected" in
    *" $1 "*) return 0 ;;
    *) return 1 ;;
  esac
}

add_kind() {
  case "$1" in
    all)
      add_kind agents
      add_kind apps
      add_kind tools
      add_kind workflows
      add_kind tables
      ;;
    agents | apps | tools | workflows | tables)
      if ! has "$1"; then
        selected+="$1 "
      fi
      ;;
    *)
      echo "Unknown kind: $1" >&2
      echo "Use agents, apps, tools, workflows, tables, or all." >&2
      exit 1
      ;;
  esac
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --remote) remote=1 ;;
    --yes) yes=1 ;;
    --dry-run) dry_run=1 ;;
    -h | --help)
      usage
      exit 0
      ;;
    --)
      shift
      while [[ $# -gt 0 ]]; do
        add_kind "$1"
        shift
      done
      break
      ;;
    -*)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
    *)
      # Accept agents,apps as well as separate arguments.
      IFS=',' read -r -a parts <<<"$1"
      for part in "${parts[@]}"; do
        if [[ -n "$part" ]]; then
          add_kind "$part"
        fi
      done
      ;;
  esac
  shift
done

if [[ "$selected" == " " ]]; then
  usage >&2
  exit 1
fi

if [[ "$remote" -eq 1 && "$yes" -eq 0 ]]; then
  if [[ ! -t 0 ]]; then
    echo "Refusing to delete the remote database without --yes." >&2
    exit 1
  fi
  printf 'Delete %s from the remote intx database? Type yes: ' "${selected# }"
  read -r answer
  if [[ "$answer" != "yes" ]]; then
    echo "Cancelled." >&2
    exit 1
  fi
  yes=1
fi

sql=""
add_sql() {
  sql+="$1"$'\n'
}

# Tool choices and triggers are removed while crafted_tools still lists the written tools.
if has tools; then
  add_sql "DELETE FROM tool_runs WHERE tool_key IN (SELECT key FROM crafted_tools);"
  add_sql "DELETE FROM agent_tools WHERE tool_key IN (SELECT key FROM crafted_tools);"
  add_sql "DELETE FROM app_tools WHERE tool_key IN (SELECT key FROM crafted_tools);"
  add_sql "DELETE FROM group_tools WHERE tool_key IN (SELECT key FROM crafted_tools);"
  add_sql "DELETE FROM tool_triggers WHERE tool_key IN (SELECT key FROM crafted_tools);"
  add_sql "DELETE FROM crafted_tool_messages;"
  add_sql "DELETE FROM crafted_tools;"
fi

if has agents; then
  add_sql "DELETE FROM chat_messages;"
  add_sql "DELETE FROM agent_audience;"
  add_sql "DELETE FROM runs;"
  add_sql "DELETE FROM agent_triggers;"
  add_sql "DELETE FROM agent_tools;"
  add_sql "DELETE FROM agent_workflows;"
  add_sql "DELETE FROM group_agents;"
  add_sql "DELETE FROM app_agents;"
  add_sql "DELETE FROM agent_records;"
  add_sql "DELETE FROM agents;"
fi

if has apps; then
  add_sql "DELETE FROM app_accesses;"
  add_sql "DELETE FROM app_records;"
  add_sql "DELETE FROM app_tools;"
  add_sql "DELETE FROM app_agents;"
  add_sql "DELETE FROM app_workflows;"
  add_sql "DELETE FROM app_versions;"
  add_sql "DELETE FROM app_messages;"
  add_sql "DELETE FROM apps;"
fi

if has workflows; then
  add_sql "DELETE FROM agent_workflows;"
  add_sql "DELETE FROM app_workflows;"
  add_sql "DELETE FROM workflow_messages;"
  add_sql "DELETE FROM workflow_jobs;"
  add_sql "DELETE FROM workflow_triggers;"
  add_sql "DELETE FROM workflows;"
fi

# Tables is the stored JSON only. Agents and apps above already remove
# the records that belong to the rows they delete.
if has tables; then
  add_sql "DELETE FROM app_records;"
  add_sql "DELETE FROM agent_records;"
fi

count_sql="SELECT"
sep=""
if has agents; then
  count_sql+="$sep (SELECT COUNT(*) FROM agents) AS agents"
  sep=","
  count_sql+="$sep (SELECT COUNT(*) FROM runs) AS agent_runs"
fi
if has apps; then
  count_sql+="$sep (SELECT COUNT(*) FROM apps) AS apps"
  sep=","
  count_sql+="$sep (SELECT COUNT(*) FROM app_accesses) AS app_accesses"
fi
if has tools; then
  count_sql+="$sep (SELECT COUNT(*) FROM crafted_tools) AS tools"
  sep=","
  count_sql+="$sep (SELECT COUNT(*) FROM tool_runs WHERE tool_key IN (SELECT key FROM crafted_tools)) AS tool_runs"
fi
if has workflows; then
  count_sql+="$sep (SELECT COUNT(*) FROM workflows) AS workflows"
  sep=","
  count_sql+="$sep (SELECT COUNT(*) FROM workflow_jobs) AS workflow_jobs"
fi
if has tables || has apps; then
  count_sql+="$sep (SELECT COUNT(*) FROM app_records) AS app_records"
  sep=","
fi
if has tables || has agents; then
  count_sql+="$sep (SELECT COUNT(*) FROM agent_records) AS agent_records"
  sep=","
fi
count_sql+=";"

target=(--local)
where="local"
if [[ "$remote" -eq 1 ]]; then
  target=(--remote)
  if [[ "$yes" -eq 1 ]]; then
    target+=(--yes)
  fi
  where="remote"
fi

raw="$(npx wrangler d1 execute intx "${target[@]}" --json --command "$count_sql")"
counts="$(node --input-type=module -e '
const raw = process.argv[1];
const start = raw.indexOf("[");
if (start < 0) {
  console.error(raw);
  process.exit(1);
}
const data = JSON.parse(raw.slice(start));
const row = data[0] && data[0].results && data[0].results[0];
if (!row) {
  console.error(raw);
  process.exit(1);
}
process.stdout.write(JSON.stringify(row));
' "$raw")"

field() {
  node --input-type=module -e 'process.stdout.write(String(JSON.parse(process.argv[1])[process.argv[2]] ?? ""))' "$counts" "$1"
}

records() {
  local count="$1"
  local name="$2"
  if [[ "$count" -eq 1 ]]; then
    printf '%s %s record' "$count" "$name"
  else
    printf '%s %s records' "$count" "$name"
  fi
}

echo "$where intx"
if has agents; then
  echo "agents: $(field agents), runs: $(field agent_runs)"
fi
if has apps; then
  echo "apps: $(field apps), opens: $(field app_accesses)"
fi
if has tools; then
  echo "tools: $(field tools), calls: $(field tool_runs)"
fi
if has workflows; then
  echo "workflows: $(field workflows), jobs: $(field workflow_jobs)"
fi
if has tables; then
  echo "tables: $(records "$(field app_records)" app), $(records "$(field agent_records)" agent)"
elif has apps || has agents; then
  if has apps; then
    echo "app records: $(field app_records)"
  fi
  if has agents; then
    echo "agent records: $(field agent_records)"
  fi
fi

if [[ "$dry_run" -eq 1 ]]; then
  printf '\n%s\n' "$sql"
  exit 0
fi

dir="$(mktemp -d "${TMPDIR:-/tmp}/intx-reset.XXXXXX")"
file="$dir/reset.sql"
trap 'rm -rf "$dir"' EXIT
printf '%s\n' "$sql" >"$file"
npx wrangler d1 execute intx "${target[@]}" --file "$file" >/dev/null
echo "Deleted."
