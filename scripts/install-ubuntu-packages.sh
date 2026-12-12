#!/usr/bin/env bash
set -euo pipefail

# Use the runner's signed Ubuntu archive only. Unrelated vendor feeds can
# reject requests even when all required Ubuntu mirrors are healthy.
sources=/etc/apt/sources.list.d/ubuntu.sources
if [[ ! -s "$sources" ]]; then
  sources=/etc/apt/sources.list
  if ! grep -Eq '^deb[[:space:]]' "$sources"; then
    echo "Missing Ubuntu package sources" >&2
    exit 1
  fi
fi
options=(
  -o "Dir::Etc::sourcelist=$sources"
  -o "Dir::Etc::sourceparts=-"
  -o "APT::Get::List-Cleanup=false"
  -o "APT::Update::Error-Mode=any"
)
sudo apt-get "${options[@]}" update
sudo apt-get "${options[@]}" install --yes --no-install-recommends "$@"
