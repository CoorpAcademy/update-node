#!/bin/bash
set -euo pipefail
unset FORCE_COLOR

tested_commit=$(git rev-parse HEAD)
git fetch --tags origin master
master_commit=$(git rev-parse FETCH_HEAD)

if [[ "$master_commit" != "$tested_commit" ]]; then
    # A retry can resume the release commit created by this run without bumping again.
    version=$(git show "$master_commit:package.json" | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).version')
    tag="v$version"
    if [[ "$(git rev-parse --verify "$master_commit^1" 2>/dev/null)" != "$tested_commit" ||
          "$(git log -1 --format=%s "$master_commit")" != "$tag" ||
          "$(git rev-parse --verify "refs/tags/$tag^{commit}" 2>/dev/null)" != "$master_commit" ]] ||
        ! git diff --quiet "$tested_commit" "$master_commit" -- . ':(exclude)package.json' ':(exclude)package-lock.json'; then
        printf 'Skipping release because master advanced beyond the tested commit.\n'
        exit 0
    fi

    git checkout --detach "$master_commit"
    package=$(node -p 'require("./package.json").name')
    published=$(npm view "$package" versions --json | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).includes(process.argv[1])' "$version")
    if [[ "$published" == true ]]; then
        printf 'Version %s is already published.\n' "$version"
        exit 0
    fi
    npm publish
    exit
fi

version=$(node -p 'require("./package.json").version')
if [[ "$(git log -1 --format=%s)" == "v$version" ]]; then
    printf 'Skipping release on the v%s version commit.\n' "$version"
    exit 0
fi

git checkout -B master "$tested_commit"
# Use the checkout action's Git credentials for pushes and GH_TOKEN for API authentication.
git remote add gh "$(git remote get-url origin)"
node ./src/index.js auto-bump --auto-token --no-force
