#!/usr/bin/env bash
# Runs every check of this project and prints a PASS/FAIL table. Usage: scripts/verify.sh [-Quick|--quick]
exec node "$(dirname "$0")/verify.mjs" "$@"
