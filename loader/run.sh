#!/usr/bin/env bash
# One-shot ECS loader task. Every step is a full, idempotent replace driven by
# ontology/registry.py.
#
#   run.sh                  schema → graph → search (the graph step empties the graph first)
#   run.sh search           rebuild the search index only; the graph is not touched
#                           (MFG_SEARCH_LABELS=Component narrows it to components)
#   run.sh schema graph     any subset; steps always run in the order above
#
# The image's ENTRYPOINT is this script, so an ECS `command` override arrives
# here as arguments. An argument that is not a step name stops the task: it
# must never fall through to the full reload.
set -euo pipefail

steps=("$@")
if [ ${#steps[@]} -eq 0 ]; then
  steps=(schema graph search)
fi
for step in "${steps[@]}"; do
  case "$step" in
    schema | graph | search) ;;
    *)
      echo "[loader] unknown step '${step}' — expected schema, graph or search; nothing was run" >&2
      exit 2
      ;;
  esac
done

wants() {
  local step
  for step in "${steps[@]}"; do
    [ "$step" = "$1" ] && return 0
  done
  return 1
}

echo "[loader] $(date -u) — steps: ${steps[*]}"
if wants schema; then
  echo "[loader] $(date -u) — schema upload via SPARQL UPDATE (named-graph replace)"
  python3 -m ontology.upload --endpoint "https://${NEPTUNE_HOST}:8182" --schema /app/ontology/schema.ttl
fi
if wants graph; then
  echo "[loader] $(date -u) — graph full reload: reset + 22 labels + registry edges (openCypher UNWIND/MERGE)"
  NEPTUNE_ENDPOINT="https://${NEPTUNE_HOST}:8182" python3 -m data.load_graph --reset
fi
if wants search; then
  echo "[loader] $(date -u) — OpenSearch index recreate + seed (Nori + KNN embeddings, one document per node of: ${MFG_SEARCH_LABELS:-every entry class})"
  OPENSEARCH_HOST="${OPENSEARCH_HOST}" AWS_REGION="${AWS_REGION:-ap-northeast-2}" python3 -m data.load_search
fi
echo "[loader] $(date -u) — done"
