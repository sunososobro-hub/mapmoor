#!/usr/bin/env bash
# Run by CI after main is green: points preview at this commit. The list is alone on the branch `channels`, so nothing is ever pushed to main.
set -euo pipefail
commit=$(git rev-parse HEAD)
node scripts/check-release.mjs --commit "$commit"
if [ "$(git ls-remote origin refs/heads/main | cut -f1)" != "$commit" ]; then echo "main has moved on; its own run publishes"; exit 0; fi
build=$(node -p 'JSON.parse(fs.readFileSync("dist/manifest.json","utf8")).build')
dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT
printf '{\n  "preview": { "commit": "%s", "build": "%s" }\n}\n' "$commit" "$build" > "$dir/preview.json"
cd "$dir"; git init -q -b channels; git add preview.json
git -c user.name=github-actions -c user.email=41898282+github-actions[bot]@users.noreply.github.com commit -qm "preview: $commit"
git -c credential.helper= -c "http.extraheader=AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 -w0)" push -qf "https://github.com/$GITHUB_REPOSITORY" channels
cat preview.json
