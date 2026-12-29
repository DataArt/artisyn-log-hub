#!/bin/sh
# Starts the server in the image, from the folder that holds index.js. LOGHUB_PROFILING=1 turns the
# profiling mode on. `exec` makes node the container's main process, so `docker stop` reaches it.
if [ "$LOGHUB_PROFILING" = "1" ]; then
  exec node --require ./profiling/probe.cjs index.js
fi
exec node index.js
