const {mkdtemp, writeFile, readFile, rm, mkdir, chmod} = require('fs').promises;
const os = require('os');
const path = require('path');
const test = require('ava').default;
const {execa, execaSync} = require('execa');
const {nodeUpgradeBase, onNodeBranch} = require('../src/core/node-branches');

const fixture = async (t, engines) => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'node-branches-'));
  t.teardown(() => rm(cwd, {recursive: true, force: true}));
  const git = (...args) => execaSync('git', args, {cwd}).stdout;
  const write = (file, contents) => writeFile(path.join(cwd, file), contents);
  const read = file => readFile(path.join(cwd, file), 'utf8');
  git('init', '--initial-branch=master');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  await write(
    'package.json',
    `${JSON.stringify({name: 'fixture', engines: engines || {node: '>=22.12.0', npm: '>=10.0.0'}})}\n`
  );
  await write('.nvmrc', 'v22.12.0\n');
  git('add', '.');
  git('commit', '-m', 'base');
  const base = nodeUpgradeBase('master', cwd);
  return {cwd, git, write, read, base};
};

test.serial(
  'each branch starts from the frozen base, commits new locks, and restores the original branch',
  async t => {
    const f = await fixture(t);
    await f.write('personal.txt', 'existing untracked');
    for (const version of ['24.10', '26.0']) {
      const result = await onNodeBranch(
        `node-${version}`,
        f.base,
        async () => {
          t.is(await f.read('.nvmrc'), 'v22.12.0\n');
          await f.write('.nvmrc', version);
          await f.write('package-lock.json', version);
          f.git('add', '.');
          return {message: `Node ${version}`};
        },
        f.cwd
      );
      t.is(f.git('branch', '--show-current'), 'master');
      t.is(f.git('rev-parse', `${result.commit}^`), f.base);
      t.is(f.git('show', `${result.commit}:package-lock.json`), version);
      t.is(await f.read('.nvmrc'), 'v22.12.0\n');
      t.is(await f.read('personal.txt'), 'existing untracked');
      t.false(f.git('ls-tree', '--name-only', result.commit).includes('personal.txt'));
    }
  }
);

test.serial('a failed preparation is cleaned, and the next branch can succeed', async t => {
  const f = await fixture(t);
  await t.throwsAsync(
    onNodeBranch(
      'bad',
      f.base,
      async () => {
        await f.write('.nvmrc', 'partial');
        await f.write('new-lock', 'partial');
        throw new Error('install failed');
      },
      f.cwd
    ),
    {message: 'install failed'}
  );
  t.is(f.git('branch', '--show-current'), 'master');
  t.is(f.git('status', '--porcelain'), '');
  const next = await onNodeBranch(
    'good',
    f.base,
    async () => {
      await f.write('.nvmrc', 'v26.0.0');
      return {message: 'success'};
    },
    f.cwd
  );
  t.truthy(next.commit);
});

test.serial('a rejected commit restores the checkout and removes only candidate files', async t => {
  const f = await fixture(t);
  await f.write('personal.txt', 'Keep me');
  const hook = path.join(f.cwd, '.git/hooks/pre-commit');
  await writeFile(hook, '#!/bin/sh\nexit 1\n');
  await chmod(hook, 0o755);
  const error = await t.throwsAsync(onNodeBranch('rejected', f.base, async () => {
    await f.write('.nvmrc', 'v24.10.3');
    await f.write('package-lock.json', 'new lock');
    f.git('add', '.');
    return {message: 'Rejected upgrade'};
  }, f.cwd));
  t.is(error.exitCode, 1);
  t.is(f.git('branch', '--show-current'), 'master');
  t.is(f.git('rev-parse', 'HEAD'), f.base);
  t.is(f.git('status', '--porcelain', '--untracked-files=no'), '');
  t.is(await f.read('.nvmrc'), 'v22.12.0\n');
  t.is(await f.read('personal.txt'), 'Keep me');
  await t.throwsAsync(f.read('package-lock.json'), {code: 'ENOENT'});
});

test.serial('the current branch cannot be replaced as an upgrade candidate', async t => {
  const f = await fixture(t);
  await t.throwsAsync(onNodeBranch('master', f.base, () => t.fail('Must not prepare'), f.cwd), {
    message: 'Cannot replace the current branch master'
  });
  t.is(f.git('rev-parse', 'HEAD'), f.base);
});

test.serial(
  'no changes create no commit, detached HEAD is restored, and dirty trees are rejected',
  async t => {
    const f = await fixture(t);
    f.git('switch', '--detach', f.base);
    const result = await onNodeBranch(
      'noop',
      f.base,
      () => Promise.resolve({message: 'noop'}),
      f.cwd
    );
    t.is(result.commit, null);
    t.is(f.git('rev-parse', 'HEAD'), f.base);
    t.is(f.git('branch', '--show-current'), '');
    await f.write('.nvmrc', 'personal edit');
    await t.throwsAsync(
      onNodeBranch('unsafe', f.base, async () => {}, f.cwd),
      {message: /clean tracked/}
    );
    t.is(await f.read('.nvmrc'), 'personal edit');
  }
);

const modules = {
  versions: require.resolve('../src/core/node'),
  github: require.resolve('../src/core/github'),
  prs: require.resolve('../src/core/node-pull-requests'),
  manager: require.resolve('../src/core/node-version-manager'),
  bump: require.resolve('../src/bump-dependencies'),
  nvmrc: require.resolve('../src/updatees/nvmrc'),
  packages: require.resolve('../src/updatees/package')
};
const workflow = (f, options = {}) =>
  execa(
    process.execPath,
    [
      '-e',
      `
  const fs = require('fs');
  const paths = ${JSON.stringify(modules)};
  const options = ${JSON.stringify(options)};
  const versions = require(paths.versions);
  const selectSupportedVersions = versions.findSupportedVersions;
  const events = [];
  versions.getSupportedNodeReleases = async () => {
    events.push(['travis-catalog']);
    return (options.versions || []).map(version => ({version: 'v' + version, npm: '11.6.0'}));
  };
  versions.findSupportedVersions = async (range, {releases} = {}) => {
    events.push(['range', range]);
    if (options.realSelection) return selectSupportedVersions(range, {
      releases,
      getVersions: async () => options.versions.map(version => ({version: 'v' + version, npm: '11.6.0'})),
      getSchedule: async () => ({
        v20: {start: '2023-04-18', end: '2026-04-30'},
        v22: {start: '2024-04-24', end: '2027-04-30'},
        v24: {start: '2025-05-06', end: '2028-04-30'},
        v26: {start: '2026-04-21', end: '2029-04-30'}
      }),
      isAvailable: async () => true, now: new Date('2026-11-09')
    });
    return (options.versions || ['22.20.0', '24.10.3', '26.0.0']).map(v => ({version: 'v' + v, npm: '11.6.0'}));
  };
  versions.findLatest = async range => {
    events.push(['legacy', range]);
    if (options.noLatest) return undefined;
    return {version: 'v24.10.3', npm: '11.6.0'};
  };
  require(paths.manager).getNodeVersionRunner = async version => commands => {
    events.push(['commands', version, commands]);
    if (options.failVersion && options.failVersion === version) {
      fs.writeFileSync('package-lock.json', 'partial');
      throw new Error('lock failed');
    }
    fs.writeFileSync('package-lock.json', JSON.stringify({node: version}));
  };
  require(paths.github).publishGithub = async (config, details) => {
    events.push(['publish', details.branch]);
    if (options.failPublish === details.branch) throw new Error('push failed');
    return {...details, pullRequest: {number: 123, html_url: 'https://example.com/pr'}};
  };
  if (options.failLegacyPublish) {
    require(paths.github).syncGithub = async (repo, base, branch) => {
      events.push(['sync', branch]);
      return {branch, commit: 'candidate', error: new Error('push failed')};
    };
  }
  require(paths.prs).closeSupersededNodePullRequests = async (config, pr, target) => {
    events.push(['close', target.major]);
  };
  require(paths.prs).cleanupNodePullRequests = async () => events.push(['cleanup']);
  if (options.fullUpgrade) {
    require(${JSON.stringify(require.resolve('../src/core/versions'))}).latestVersionForPackage = async () => '2.0.0';
    require(paths.packages).updateLock = async () => events.push(['dependency-lock']);
  }
  if (options.failWrite) {
    require(paths.packages).updatePackageEngines = async () => { throw new Error('write failed'); };
    require.cache[paths.nvmrc] = {exports: async version => {
      await new Promise(resolve => setTimeout(resolve, 100));
      fs.writeFileSync('.nvmrc', 'v' + version);
    }};
  }
  const config = {
    node: {package: options.packages || ['package.json'], nvmrc: ['.nvmrc'], travis: options.travis, preserveSameMajor: options.preserveSameMajor},
    package: 'package.json', packageContent: JSON.parse(fs.readFileSync('package.json')),
    local: !options.remote, baseBranch: 'master', packageManager: 'npm',
    node_range: options.range, exact: options.exact, loose: options.loose,
    lernaMonorepo: options.lerna,
    dependencies: options.fullUpgrade ? [{name: 'deps', dependencies: ['example-dep']}] : [],
    reviewers: [], teamReviewers: [],
    argv: {scope: 'api', syncLock: options.syncLock !== false, preCommitBumpCommand: options.noCommands ? [] : ['verify']}
  };
  require(paths.bump)(config, {onlyNodeVersion: !options.fullUpgrade, nodeVersionOverride: options.target})
    .catch(error => { console.error(error.message); process.exitCode = 2; })
    .finally(() => console.log('EVENTS:' + JSON.stringify(events)));
`
    ],
    {cwd: f.cwd, reject: false, env: {PATH: f.cwd + path.delimiter + process.env.PATH}}
  );
const events = result => JSON.parse(result.stdout.split('EVENTS:')[1].trim());
const pkgAt = (f, ref, file = 'package.json') => JSON.parse(f.git('show', `${ref}:${file}`));

const addTravisConfig = async f => {
  const file = '.travis.yml';
  await f.write(file, 'language: node_js\nnode_js:\n  - 22.12.0\n');
  f.git('add', file);
  f.git('commit', '-m', 'Configure Travis');
  return [file];
};

const travisAt = (f, ref) => require('yaml').parse(f.git('show', `${ref}:.travis.yml`)).node_js;

test.serial('each automatic upgrade generates a Travis matrix for the resulting engine range', async t => {
  const f = await fixture(t, {node: '>=22.12.0'});
  const versions = ['22.23.4', '24.10.3', '26.0.0'];
  const result = await workflow(f, {travis: await addTravisConfig(f), versions, realSelection: true});
  t.is(result.exitCode, 0, result.stderr);
  t.deepEqual(travisAt(f, 'update-node-api-v22.23'), versions);
  t.deepEqual(travisAt(f, 'update-node-api-v24.10'), versions.slice(1));
  t.deepEqual(travisAt(f, 'update-node-api-v26.0'), versions.slice(2));
  t.deepEqual(events(result).filter(([event]) => event === 'travis-catalog'), [['travis-catalog']]);
});

test.serial('the Travis matrix uses a compatible release when the selected patch is outside a preserved range', async t => {
  const f = await fixture(t, {node: '>=22.12.0 <22.15.0'});
  const versions = ['22.14.2', '22.23.4', '24.10.3', '26.0.0'];
  const result = await workflow(f, {travis: await addTravisConfig(f), versions, realSelection: true});
  t.is(result.exitCode, 0, result.stderr);
  t.deepEqual(travisAt(f, 'update-node-api-v22.23'), ['22.14.2']);
});

test.serial('an explicit target keeps compatible higher Node majors in the Travis matrix', async t => {
  const f = await fixture(t);
  const versions = ['22.23.4', '24.10.3', '26.0.0'];
  const result = await workflow(f, {travis: await addTravisConfig(f), versions, target: '24'});
  t.is(result.exitCode, 0, result.stderr);
  t.deepEqual(travisAt(f, 'master'), versions.slice(1));
});

test.serial(
  'full local workflow prepares independent alternatives with per-file minima and selected-runtime locks',
  async t => {
    const f = await fixture(t);
    await f.write('second.json', JSON.stringify({engines: {node: '>=24.1.0', npm: '^10.9.0'}}));
    f.git('add', 'second.json');
    f.git('commit', '-m', 'second package');
    const base = f.git('rev-parse', 'HEAD');
    const result = await workflow(f, {packages: ['package.json', 'second.json']});
    t.is(result.exitCode, 0, result.stderr);
    t.regex(result.stdout, /Skipping update-node-api-v22.20/);
    for (const version of ['24.10.3', '26.0.0']) {
      const branch = `update-node-api-v${version.split('.').slice(0, 2).join('.')}`;
      t.is(f.git('rev-parse', `${branch}^`), base);
      t.is(pkgAt(f, branch).engines.node, `>=${version}`);
      t.deepEqual(JSON.parse(f.git('show', `${branch}:package-lock.json`)), {node: version});
    }
    t.deepEqual(pkgAt(f, 'update-node-api-v24.10', 'second.json').engines, {
      node: '>=24.1.0',
      npm: '^10.9.0'
    });
    t.is(f.git('branch', '--show-current'), 'master');
    t.is(f.git('status', '--porcelain'), '');
  }
);

test.serial('same-major engines are preserved while pins and lockfiles refresh', async t => {
  const f = await fixture(t);
  const result = await workflow(f, {versions: ['22.20.0']});
  t.is(result.exitCode, 0, result.stderr);
  t.deepEqual(pkgAt(f, 'update-node-api-v22.20').engines, {node: '>=22.12.0', npm: '>=10.0.0'});
  t.is(f.git('show', 'update-node-api-v22.20:.nvmrc'), 'v22.20.0');
  t.deepEqual(events(result)[1], ['commands', '22.20.0', ['npm install', 'verify']]);
});

test.serial(
  'lock failure is rolled back, other majors continue, and the final result fails',
  async t => {
    const f = await fixture(t);
    const result = await workflow(f, {failVersion: '24.10.3'});
    t.is(result.exitCode, 2);
    t.regex(result.stderr, /Node upgrades failed: update-node-api-v24.10/);
    t.is(f.git('rev-parse', 'update-node-api-v24.10'), f.base);
    t.is(pkgAt(f, 'update-node-api-v26.0').engines.node, '>=26.0.0');
    t.is(f.git('status', '--porcelain'), '');
    t.is(f.git('branch', '--show-current'), 'master');
  }
);

test.serial(
  'publishing alternatives never cleans up PRs and continues after a publication failure',
  async t => {
    const f = await fixture(t);
    const result = await workflow(f, {remote: true, failPublish: 'update-node-api-v24.10'});
    t.is(result.exitCode, 2);
    t.deepEqual(
      events(result).filter(event => ['publish', 'close', 'cleanup'].includes(event[0])),
      [
        ['publish', 'update-node-api-v22.20'],
        ['publish', 'update-node-api-v24.10'],
        ['publish', 'update-node-api-v26.0']
      ]
    );
  }
);

test.serial('explicit targets stay on the legacy path and respect formatting flags', async t => {
  const f = await fixture(t);
  const result = await workflow(f, {target: '24', exact: true});
  t.is(result.exitCode, 0, result.stderr);
  t.deepEqual(events(result)[0], ['legacy', '24']);
  t.is(pkgAt(f, 'master').engines.node, '24.10.3');
});

test.serial('an explicit target reports publication failures and fails the command', async t => {
  const f = await fixture(t);
  const result = await workflow(f, {target: '24', remote: true, failLegacyPublish: true});
  t.is(result.exitCode, 2);
  t.regex(result.stdout, /Failed update-node-api-v24\.10\.3: push failed/);
  t.regex(result.stderr, /Node upgrades failed: update-node-api-v24\.10\.3/);
});

test.serial(
  'effective ranges are passed through, and no-sync-lock still runs precommit commands',
  async t => {
    const f = await fixture(t);
    const result = await workflow(f, {range: '>=24 <26', versions: ['24.10.3', '26.0.0'], realSelection: true, syncLock: false});
    t.is(result.exitCode, 0, result.stderr);
    t.deepEqual(events(result).slice(0, 2), [
      ['range', '>=24 <26'],
      ['commands', '24.10.3', ['verify']]
    ]);
  }
);

test.serial('an unchanged candidate creates no commit or PR', async t => {
  const f = await fixture(t);
  const result = await workflow(f, {
    versions: ['22.12.0'],
    syncLock: false,
    noCommands: true,
    remote: true
  });
  t.is(result.exitCode, 0, result.stderr);
  t.is(f.git('rev-parse', 'update-node-api-v22.12'), f.base);
  t.deepEqual(events(result), [['range', '>=22.12.0']]);
  t.is(f.git('rev-parse', 'HEAD'), f.base);
});

test.serial('a caret engine range publishes independent PRs for Node 22, 24 and 26', async t => {
  const originalEngines = {node: '^22.22.2', npm: '^10.0.0'};
  const f = await fixture(t, originalEngines);
  const result = await workflow(f, {
    remote: true, realSelection: true,
    versions: ['20.19.0', '22.22.1', '22.23.4', '24.22.2', '26.13.0']
  });
  t.is(result.exitCode, 0, result.stderr);
  t.deepEqual(events(result).filter(event => event[0] === 'publish'), [
    ['publish', 'update-node-api-v22.23'],
    ['publish', 'update-node-api-v24.22'],
    ['publish', 'update-node-api-v26.13']
  ]);
  t.deepEqual(pkgAt(f, 'update-node-api-v22.23').engines, originalEngines);
  t.deepEqual(pkgAt(f, 'update-node-api-v24.22').engines, {node: '>=24.22.2', npm: '>=11.6.0'});
  t.deepEqual(pkgAt(f, 'update-node-api-v26.13').engines, {node: '>=26.13.0', npm: '>=11.6.0'});
  for (const branch of ['update-node-api-v22.23', 'update-node-api-v24.22', 'update-node-api-v26.13'])
    t.is(f.git('rev-parse', `${branch}^`), f.base);
  t.is(f.git('rev-parse', 'HEAD'), f.base);
  t.is(f.git('branch', '--show-current'), 'master');
  t.deepEqual(pkgAt(f, 'master').engines, originalEngines);
});

test.serial('automatic upgrades ignore engine upper bounds while retaining their minimum', async t => {
  const f = await fixture(t, {node: '>=24.9 <26'});
  const result = await workflow(f, {
    remote: true, realSelection: true,
    versions: ['22.20.0', '24.10.3', '26.0.0']
  });
  t.is(result.exitCode, 0, result.stderr);
  t.deepEqual(events(result).filter(event => event[0] === 'publish'), [
    ['publish', 'update-node-api-v24.10'], ['publish', 'update-node-api-v26.0']
  ]);
  t.is(f.git('branch', '--list', 'update-node-api-v22.*'), '');
  t.is(pkgAt(f, 'update-node-api-v24.10').engines.node, '>=24.9 <26');
  t.is(pkgAt(f, 'update-node-api-v26.0').engines.node, '>=26.0.0');
});

test.serial(
  'all pending file writes settle before failure cleanup restores the checkout',
  async t => {
    const f = await fixture(t);
    const result = await workflow(f, {versions: ['24.10.3'], failWrite: true});
    t.is(result.exitCode, 2);
    t.regex(result.stdout, /write failed/);
    t.is(f.git('branch', '--show-current'), 'master');
    t.is(f.git('status', '--porcelain'), '');
    t.is(await f.read('.nvmrc'), 'v22.12.0\n');
  }
);

test.serial(
  'configured false raises same-major engines and still activates the selected runtime',
  async t => {
    const f = await fixture(t);
    const result = await workflow(f, {versions: ['22.20.0'], preserveSameMajor: false});
    t.is(result.exitCode, 0, result.stderr);
    t.deepEqual(pkgAt(f, 'update-node-api-v22.20').engines, {node: '>=22.20.0', npm: '>=11.6.0'});
    t.deepEqual(events(result)[1], ['commands', '22.20.0', ['npm install', 'verify']]);
  }
);

test.serial('configured true preserves same-major engines for an explicit target', async t => {
  const f = await fixture(t, {node: '>=24.1.0', npm: '^10.0.0'});
  const result = await workflow(f, {target: '24', preserveSameMajor: true});
  t.is(result.exitCode, 0, result.stderr);
  t.deepEqual(pkgAt(f, 'master').engines, {node: '>=24.1.0', npm: '^10.0.0'});
  t.is(f.git('show', 'master:.nvmrc'), 'v24.10.3');
});

test.serial(
  'an explicit target still raises same-major engines when the setting is omitted',
  async t => {
    const f = await fixture(t, {node: '>=24.1.0', npm: '^10.0.0'});
    const result = await workflow(f, {target: '24'});
    t.is(result.exitCode, 0, result.stderr);
    t.deepEqual(pkgAt(f, 'master').engines, {node: '>=24.10.3', npm: '>=11.6.0'});
  }
);

test.serial('no supported alternatives leave the checkout untouched', async t => {
  const f = await fixture(t);
  const result = await workflow(f, {versions: []});
  t.is(result.exitCode, 0, result.stderr);
  t.regex(result.stdout, /No supported even Node releases match this range/);
  t.deepEqual(events(result), [['range', '>=22.12.0']]);
  t.is(f.git('rev-parse', 'HEAD'), f.base);
  t.is(f.git('branch', '--list', 'update-node-*'), '');
  t.is(f.git('status', '--porcelain'), '');
});

test.serial('an explicit target without a matching release fails before editing files', async t => {
  const f = await fixture(t);
  const result = await workflow(f, {target: '999', noLatest: true});
  t.is(result.exitCode, 2);
  t.regex(result.stderr, /No available Node release matches 999/);
  t.deepEqual(events(result), [['legacy', '999']]);
  t.is(f.git('status', '--porcelain'), '');
});

test.serial('dependency upgrades finish before reporting an earlier Node candidate failure', async t => {
  const f = await fixture(t);
  const pkg = JSON.parse(await f.read('package.json'));
  pkg.dependencies = {'example-dep': '^1.0.0'};
  await f.write('package.json', JSON.stringify(pkg));
  f.git('add', '.');
  f.git('commit', '-m', 'dependency fixture');
  const result = await workflow(f, {fullUpgrade: true, failVersion: '24.10.3'});
  t.is(result.exitCode, 2);
  t.regex(result.stderr, /Node upgrades failed: update-node-api-v24.10/);
  t.deepEqual(pkgAt(f, 'master').dependencies, {'example-dep': '^2.0.0'});
  t.deepEqual(pkgAt(f, 'update-node-api-v26.0').dependencies, {'example-dep': '^1.0.0'});
  t.true(events(result).some(event => event[0] === 'dependency-lock'));
  t.is(f.git('branch', '--show-current'), 'master');
  t.is(f.git('status', '--porcelain'), '');
});

test.serial('lerna packages use their own minima and ignore discovery warnings on stderr', async t => {
  const f = await fixture(t);
  for (const name of ['a', 'b']) await mkdir(path.join(f.cwd, 'packages', name), {recursive: true});
  await f.write('packages/a/package.json', JSON.stringify({engines: {node: '>=22.12.0', npm: '^10.0.0'}}));
  const sameMajor = JSON.stringify({engines: {node: '>=24.1.0'}});
  await f.write('packages/b/package.json', sameMajor);
  await f.write('npx', `#!/usr/bin/env node
require('node:assert/strict').deepEqual(process.argv.slice(2), ['lerna', 'list', '--json', '--loglevel', 'error']);
console.error('Discovery warning on stderr');
console.log(JSON.stringify(['a', 'b'].map(name => ({location: require('node:path').resolve('packages', name)}))));
`);
  await chmod(path.join(f.cwd, 'npx'), 0o755);
  f.git('add', '.');
  f.git('commit', '-m', 'lerna fixture');
  const result = await workflow(f, {lerna: true});
  t.is(result.exitCode, 0, result.stderr);
  t.regex(result.stdout, /Skipping update-node-api-v22.20/);
  t.deepEqual(pkgAt(f, 'update-node-api-v24.10', 'packages/a/package.json').engines, {
    node: '>=24.10.3', npm: '>=11.6.0'
  });
  t.is(f.git('show', 'update-node-api-v24.10:packages/b/package.json'), sameMajor);
  t.deepEqual(pkgAt(f, 'update-node-api-v26.0', 'packages/b/package.json').engines, {node: '>=26.0.0'});
  t.is(f.git('branch', '--show-current'), 'master');
  t.is(f.git('status', '--porcelain'), '');
});
