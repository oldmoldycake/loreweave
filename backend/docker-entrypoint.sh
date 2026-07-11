#!/bin/sh
set -e

# Apply migrations on startup (disable with RUN_MIGRATIONS=0, e.g. when a
# separate migration job owns this in k8s).
if [ "${RUN_MIGRATIONS:-1}" = "1" ]; then
  alembic upgrade head
fi

exec "$@"
