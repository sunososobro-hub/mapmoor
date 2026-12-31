#!/usr/bin/env bash
# Only for map-compare: runs named steps of a workflow of tin-apocalypse as they are written there, in the folder it is run in.
#   tools/map/old-steps.sh <workflow.yml> <name of a step>...
# The Geofabrik files are not downloaded again: they have to be here already, so that both tools read the same.
set -euo pipefail
workflow=$1; shift
PLANETILER=$(python3 -c 'import sys, yaml; print(yaml.safe_load(open(sys.argv[1]))["env"]["PLANETILER"])' "$workflow"); export PLANETILER
for name in "$@"; do
  text=$(python3 -c 'import sys, yaml
print(*[s["run"] for s in yaml.safe_load(open(sys.argv[1]))["jobs"]["cut"]["steps"] if s.get("name") == sys.argv[2]])' "$workflow" "$name" | sed '/^curl .*download\.geofabrik\.de/d')
  case "$text" in
    '') echo "FAIL no step \"$name\" in $workflow" >&2; exit 1 ;;
    *'${{'*|*upload.py*) echo "FAIL the step \"$name\" is not one to run here" >&2; exit 1 ;;
  esac
  echo "::group::$name"
  printf '%s\n' "$text" > "${RUNNER_TEMP:-/tmp}/old-step.sh"
  bash -e "${RUNNER_TEMP:-/tmp}/old-step.sh"
  echo '::endgroup::'
done
