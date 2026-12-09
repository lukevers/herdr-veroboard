#!/bin/sh
input=$(cat)
case "$input" in
  *tab.new*) ;;
  *) exit 0 ;;
esac
printf '%s' "$input" | sh "$(dirname "$0")/node.sh" "$(dirname "$0")/launch-guard.js" "$1"
exit $?
