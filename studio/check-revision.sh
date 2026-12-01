#!/usr/bin/env bash
# Run from the operator checkout after reviewing the requested commit.
set -euo pipefail
revision=$(git rev-parse --verify "${1:?pass the reviewed commit}^{commit}")
repo=max-panfilov/plane
context=studio/web
status() {
  gh api --method POST "repos/$repo/statuses/$revision" \
    -f "context=$context" -f "state=$1" -f "description=$2" --silent
}
status pending 'Building and checking the web image on studio CI'
if ssh -o BatchMode=yes "${PLANE_CI_SSH:-plane-studio-ci}" "$revision"; then
  status success 'Web image built and checked for this commit'
else
  status failure 'Web build or artifact checks failed'
  exit 1
fi
