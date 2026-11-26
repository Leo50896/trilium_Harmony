#!/usr/bin/env bash
# Shared QA runner for this repository.
#
# Every case under qa/<task-id>/ is a Node-loadable ES module named *.test.mjs.
# Cases run on the Node on PATH (this machine: v26); they import the app's own
# pure-logic .ts/.js sources directly. The device test module runs under
# `hdc ... aa test`, not here (see qa/gaps.md G1).
#
# Run from the repository root: bash qa/run-all.sh
#
# This file is maintained by the PM, never by a task or by QA: two QA agents
# writing it at once would lose one task's cases and still print a green total.
#
# This is the POSIX twin of qa/run-all.ps1. Both must report the same counts:
# one vote per suite, the silent-suite guard counted once, and an elapsed line.
set -u

cd "$(dirname "$0")/.." || exit 1

node_bin="${NODE:-node}"
if ! command -v "$node_bin" >/dev/null 2>&1; then
  echo "run-all: no node on PATH (set NODE=/path/to/node)" >&2
  exit 1
fi

started=$(date +%s)
suites=0
failed=0
case_pass=0
case_fail=0

for test_file in $(find qa -name '*.test.mjs' -type f | sort); do
  suites=$((suites + 1))
  echo "--- $test_file"
  output=$("$node_bin" "$test_file" 2>&1)
  status=$?
  echo "$output" | sed -e 's/\x1b\[[0-9;]*m//g' | grep -E '^(✔|✖|# (T-32|G24)\b|ℹ (tests|pass|fail))' | sed -e 's/^/    /'
  p=$(echo "$output" | sed -e 's/\x1b\[[0-9;]*m//g' | grep -oE 'pass [0-9]+' | tail -1 | grep -oE '[0-9]+')
  f=$(echo "$output" | sed -e 's/\x1b\[[0-9;]*m//g' | grep -oE 'fail [0-9]+' | tail -1 | grep -oE '[0-9]+')
  case_pass=$((case_pass + ${p:-0}))
  case_fail=$((case_fail + ${f:-0}))
  # A suite that registers no assertion exits 0 while proving nothing; the
  # child's exit code alone would call that green. One suite gets one vote.
  suite_bad=0
  if [ "${p:-0}" -lt 1 ]; then
    echo "    !! no assertion ran in this suite"
    suite_bad=1
  fi
  if [ "$status" -ne 0 ]; then
    suite_bad=1
  fi
  if [ "$suite_bad" -ne 0 ]; then
    failed=$((failed + 1))
  fi
done

elapsed=$(( $(date +%s) - started ))

echo
echo "run-all: $suites suite(s), $case_pass case(s) passed, $case_fail case(s) failed, $failed suite(s) with a non-zero exit"
echo "run-all: elapsed ${elapsed}s"
[ "$failed" -eq 0 ] || exit 1
