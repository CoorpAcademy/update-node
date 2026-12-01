# Update node :outbox_tray:

[![Npm version](https://img.shields.io/npm/v/@coorpacademy/update-node.svg)](https://www.npmjs.com/package/@coorpacademy/update-node)
[![Build Status](https://app.travis-ci.com/CoorpAcademy/update-node.svg?token=KnYzxEMEXjZwczDR8x2L&branch=master)](https://travis-ci.com/CoorpAcademy/update-node)
[![Github Actions Status](https://github.com/coorpacademy/update-node/actions/workflows/ci.yml/badge.svg)](https://github.com/CoorpAcademy/update-node/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/CoorpAcademy/update-node/branch/master/graph/badge.svg)](https://codecov.io/gh/CoorpAcademy/update-node)

Update Node automates Node.js and dependency upgrades, opens GitHub pull requests, and can bump and publish packages. Run it in CI for routine updates or use the CLI to target a specific upgrade from your checkout.

## Options :gear:

Requires Node.js 22.12.0 or newer.

```text
$ update-node --help
update-node [command]

Commands:
  update-node bump-dependencies  Upgrade Node.js and configured dependency
                                 clusters, then open pull requests
                                                          [aliases: upgrade, bd]
  update-node auto-bump          Bump the package version and publish if
                                 configured               [aliases: version, ab]
  update-node cleanup-prs        Comment on and close superseded generated
                                 Node.js upgrade pull requests
  update-node validate           Check the update-node configuration against its
                                 schema                         [aliases: check]
  update-node setup              Create .update-node.json using detected
                                 repository settings         [aliases: scaffold]

Options:
      --version                        Show version number             [boolean]
  -l, --local                          Keep upgrades and releases local [boolean]
  -v, --verbose                        Include stack traces when a command fails
                                                                       [boolean]
  -t, --token                          GitHub token used for authentication
                                                                        [string]
  -a, --autoToken, --at, --auto-token  Use the GitHub token from GH_TOKEN or gh
                                       auth token                      [boolean]
  -A, --auto                           Choose an upgrade or release from the
                                       current branch and commit       [boolean]
  -F, --folder                         Change to this folder before running the
                                       command                          [string]
  -s, --scope                          Scope for upgrade titles and branch
                                       names; does not change folders   [string]
  -C, --config                         Read configuration from this file instead
                                       of .update-node.json             [string]
  -d, --default-config, --default      Infer configuration when no configuration
                                       file is found                   [boolean]
  -c, --clean                          Stash changes, check out master and pull
                                       its upstream                    [boolean]
      --sync-lock                      Refresh lockfiles after a Node.js
                                       upgrade; disable with --no-sync-lock
                                                       [boolean] [default: true]
  -b, --pre-commit-bump-command        Commands to run before committing a
                                       Node.js upgrade; include their changes
                                                                         [array]
  -p, --pre-clean-command              Commands to run before stashing changes
                                       and checking out master           [array]
  -P, --post-clean-command             Commands to run after the clean checkout
                                       and pull                          [array]
  -f, --force                          Push with --force instead of
                                       --force-with-lease              [boolean]
  -h, --help                           Show help                       [boolean]

Upgrade related options:
  -T, --target                           Node.js version or range to target
                                                                        [string]
      --ignoreDependencies, --only-node  Upgrade only Node.js; skip dependency
                                         clusters                      [boolean]
      --lerna                            Update package engines in Lerna
                                         workspaces during a Node.js upgrade
                                                                       [boolean]
  -m, --message                          Append a message to upgrade commits and
                                         pull requests                  [string]
  -r, --reviewers                        Additional GitHub reviewers, separated
                                         by commas                      [string]
  -R, --teamReviewers                    Additional GitHub team reviewers,
                                         separated by commas            [string]
      --exact                            Use exact Node.js and npm engine
                                         versions     [boolean] [default: false]
      --loose                            Use >= for engine ranges; --no-loose
                                         preserves existing prefixes
                                                       [boolean] [default: true]

Examples:
  update-node setup                         Create a configuration for the
                                            current repository
  update-node bump-dependencies             Upgrade Node.js and configured
  --auto-token                              dependencies
  update-node auto-bump --auto-token        Create a release using the
                                            configured rules
  update-node cleanup-prs --repo            Clean up superseded Node.js upgrade
  owner/name --auto-token                   PRs in any repository
```

Run `update-node <command> --help` for command-specific options.

## Configuration :wrench:

Add `.update-node.json` at the repository root or generate one with `update-node setup`.

### Base settings :gear:

- `repoSlug` — GitHub repository as `owner/name`
- `baseBranch` — target branch, typically `master`
- `reviewers`, `teamReviewers` — reviewer lists, default `[]`
- `label` — upgrade PR label (default `Upgrades :outbox_tray:`)
- `packageManager` — `npm` or `yarn`. Setup detects Yarn from `yarn.lock`.

### Auto-bump :rocket:

Set `auto-bump` to `true` to use the defaults, an object to configure releases, or `false` to disable them.
Set `publish: true` to run `npm publish` after the version bump, or use `publish-command` to supply your own command.

Auto-bump uses the first release type that matches the current commit message. The table lists the default keywords in priority order.

| Release type | Default keywords |
| --- | --- |
| `noop` | `#noop`, `#norelease`, `#no_release`, `#no-release` |
| `major` | `#major` |
| `patch` | `#patch`, `#bug`, `#fix`, `#tweak`, `#updates` |
| `minor` | `#minor`, also the default when no keyword matches |

This can be tweaked with `custom-keywords` that extends the defaults and `keywords` that replaces them. Each release type accepts a string or list of case-insensitive [minimatch] patterns. Use `release-type-command` for custom selection and define path of external program/script.
Other options:
- `auto-clean-up` — close superseded Node.js upgrade PRs before bumping the version. Defaults to `true`. See [PR cleanup](#pr-cleanup-broom).
- `bump-command` — run a custom version bump command. Defaults to `npm version -m "v%s"`. Auto-bump appends the selected release type.
- `sync-branch` — after the release, reset the named branch to `master` and push it.
- `merge-branch` — after the release, merge `master` into the named branch and push it.

### Node.js upgrades :green_circle:

Automatic upgrades prepare one PR per supported even Node major at or above the primary package's minimum `engines.node` version. For example, `^22.22.2` can produce Node 22, 24, and 26 PRs. Each major uses the newest release with an exact Docker tag. Use `--target` for a single upgrade.

Each candidate starts from the same base commit. A new major raises the Node engine minimum to the selected release and updates an existing npm engine to the bundled version. Automatic same-major upgrades keep engine ranges by default and refresh pins and lockfiles.

Automatic upgrade branches use the configured prefix, scope, major, and minor, such as `update-node-api-v24.10`. Further patch releases reuse the same branch and PR. An explicit `--target` uses the fixed `update-node` prefix and the full selected version, such as `update-node-v24.10.3`.
The command tries every upgrade and exits with an error if any fail.

Lockfile sync and pre-commit commands use `nvm` or, when nvm is unavailable, `n`. Automatic upgrades activate the selected release. Use `--no-sync-lock` and omit pre-commit commands to run without a version manager.

#### `node` property fields

- `branch` — prefix for upgrade branch names
- `exact` — write exact Node.js and npm engine versions. Defaults to `false` and takes precedence over `loose` when enabled.
- `loose` — write `>=` engine ranges by default. Set to `false` to keep existing prefixes such as `^` or `~`. The CLI equivalents are `--exact` and `--no-loose`.
- `preserveSameMajor` — keep existing Node and npm engine ranges on same-major upgrades. Defaults to `true` for automatic upgrades and `false` with `--target`.
- `nvmrc` — update the Node version in `.nvmrc`, keeping its current precision.
- `dockerfile` — update Node image tags in `Dockerfile`, keeping their current precision.
- `travis` — update the top-level `node_js` matrix in `.travis.yml` with one release per supported even Node major that satisfies the resulting `engines.node` range. The selected upgrade release comes first when it satisfies the range.
- `package` — update Node.js and npm engines in `package.json`.
- `serverless` — update Node runtimes in `serverless.yml`.
- `lerna` — update engines across Lerna workspaces. Enable with `--lerna` or let setup detect Lerna.

Each file option (`nvmrc`, `dockerfile`, `travis`, `package`, and `serverless`) accepts `true` for the filename shown above, a single path, or an array of paths. Paths are relative to the config file. For example, set `dockerfile` to `["Dockerfile", "services/api/Dockerfile"]` to update both files. Use `false` or omit a file option to skip it. Set `node: false` to disable Node.js upgrades.

### PR cleanup :broom:

Before creating a version commit, auto-bump checks whether update branch HEAD represents a merged Node upgrade PR. It closes superseded PRs for lower majors or older releases in the same major and comments `Superseeded by #<merged-PR-number>`. Cleanup failures produce a warning and the release continues. Opt out with `auto-bump.auto-clean-up: false`

Run `update-node cleanup-prs --auto-token` to clean up across all major lines. A newer merged upgrade takes precedence.
Otherwise, the newest open PR in each major supersedes older PRs in that major.

Use `--repo owner/name` to target another repository from any directory. The command uses that repository's default branch and skips local configuration. Cleanup matches generated PRs by repository, base, prefix, and scope ( and also recognizes older full-version branches).

### Dependency updates :package:
The `dependencies` item is here to define the set of dependencies clusters you want to upgrade.

A cluster config have the following properties:
- `name`: The name of the cluster
- `message`: The name of the commit, and the Pull Request
- `branch`: The branch to use to open the pull request
- `dependencies`: The (production) dependencies to be updated.
- `devDependencies`: The dev dependencies to be updated.

Use package names such as `eslint` or [minimatch] globs such as `eslint-plugin-*` and `@babel/*`.

## Example configuration :clipboard:

```json
{
  "repoSlug": "Coorpacademy/update-node",
  "baseBranch": "master",
  "packageManager": "npm",
  "reviewers": [],
  "teamReviewers": [
    "env:TEAM_REVIEWERS"
  ],
  "label": "Upgrades :outbox_tray:",
  "auto-bump": {
    "auto-clean-up": true,
    "publish": true,
    "keywords": {
      "noop": ["#noop", "Update *#*"],
      "major": "#major",
      "minor": true,
      "patch": ["#bug", "#tweak", "plugging", "#updates"]
    }
  },
  "node": {
    "branch": "upgrade-node",
    "exact": false,
    "loose": true,
    "preserveSameMajor": true,
    "nvmrc": true,
    "dockerfile": false,
    "travis": false,
    "package": true,
    "serverless": false,
    "lerna": false
  },
  "dependencies": [
    {
      "name": "core",
      "message": "Update core dependencies",
      "branch": "update-core",
      "dependencies": [
        "bluebird",
        "yaml",
        "lodash",
        "minimatch",
        "yargs",
        "protocall",
        "request",
        "semver",
        "shelljs"
      ]
    },
    {
      "name": "testing-tools",
      "message": "Update Testing dependencies",
      "devDependencies": [
        "ava",
        "istanbul",
        "codecov",
        "nyc"
      ]
    },
    {
      "name": "eslint",
      "message": "Update eslint",
      "devDependencies": [
        "eslint",
        "@coorpacademy/eslint-plugin-coorpacademy"
      ]
    }
  ]
}
```

[Validation schema](./src/core/config.js) · [Integration example](./test/integration/.update-node.json)

## Contributing :raising_hand:

[Testing and publishing instructions](./CONTRIBUTING.md)

[minimatch]: https://www.npmjs.com/package/minimatch
