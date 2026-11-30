const {mkdir, mkdtemp, readFile, rm, writeFile} = require('fs/promises');
const os = require('os');
const path = require('path');
const test = require('ava').default;
const {execa} = require('execa');

const selfUpdate = path.resolve(__dirname, '../scripts/self-update.sh');

const fixture = async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'update-node-release-'));
  t.teardown(() => rm(directory, {recursive: true, force: true}));
  const remote = path.join(directory, 'remote.git');
  const cwd = path.join(directory, 'checkout');
  const bin = path.join(directory, 'bin');
  const trace = path.join(directory, 'trace');
  await execa('git', ['init', '--bare', '--initial-branch=master', remote]);
  await execa('git', ['clone', remote, cwd]);
  const git = async (...args) => {
    const {stdout} = await execa('git', args, {cwd});
    return stdout;
  };
  const writeVersion = version =>
    writeFile(path.join(cwd, 'package.json'), JSON.stringify({name: 'release-fixture', version}));
  await git('config', 'user.name', 'Release Fixture');
  await git('config', 'user.email', 'release@example.invalid');
  await mkdir(path.join(cwd, 'src'));
  await mkdir(bin);
  await writeVersion('1.0.0');
  await writeFile(
    path.join(cwd, 'src', 'index.js'),
    `require(${JSON.stringify(require.resolve('../src/index.js'))}).main();\n`
  );
  await writeFile(
    path.join(cwd, '.update-node.json'),
    JSON.stringify({
      repoSlug: 'org/repo',
      baseBranch: 'master',
      node: false,
      'auto-bump': {'auto-clean-up': false, publish: true},
      dependencies: []
    })
  );
  await writeFile(
    path.join(bin, 'gh'),
    '#!/bin/sh\ntest "$*" = "auth token" && printf "dummy\\n"\n',
    {mode: 0o755}
  );
  await writeFile(
    path.join(bin, 'npm'),
    `#!/bin/sh
case "$1" in
  version) PATH="$RELEASE_TEST_PATH" exec npm "$@" ;;
  view) printf '%s\\n' "$PUBLISHED_VERSIONS" ;;
  publish) printf 'publish %s\\n' "$(node -p 'require("./package.json").version')" >> "$TRACE" ;;
  *) exit 3 ;;
esac
`,
    {mode: 0o755}
  );
  await git('add', '.');
  await git('commit', '-m', 'Tested commit');
  await git('push', 'origin', 'master');
  const tested = await git('rev-parse', 'HEAD');
  const advance = async ({release = false, changeSource = false} = {}) => {
    if (release) {
      await writeVersion('1.1.0');
      if (changeSource) await writeFile(path.join(cwd, 'src', 'index.js'), '// Untested code\n');
      await git('commit', '-am', 'v1.1.0');
      await git('tag', 'v1.1.0');
    } else await git('commit', '--allow-empty', '-m', 'New untested commit');
    await git('push', 'origin', 'master', '--tags');
    await git('checkout', '--detach', tested);
  };
  return {
    advance,
    remoteRefs: () => git('ls-remote', 'origin', 'refs/heads/master', 'refs/tags/v1.1.0^{}'),
    trace: () =>
      readFile(trace, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return '';
      }),
    run: (versions = ['1.0.0']) =>
      execa('bash', [selfUpdate], {
        cwd,
        env: {
          PATH: `${bin}${path.delimiter}${process.env.PATH}`,
          RELEASE_TEST_PATH: process.env.PATH,
          TRACE: trace,
          PUBLISHED_VERSIONS: JSON.stringify(versions)
        }
      })
  };
};

test('release automation runs the existing autobump with a fast-forward push', async t => {
  const f = await fixture(t);
  const {stdout} = await f.run();
  const remoteRefs = await f.remoteRefs();
  const refs = remoteRefs.split('\n');
  const [head, tag] = refs.map(ref => ref.split('\t')[0]);
  t.is(refs.length, 2);
  t.is(head, tag);
  t.regex(stdout, /git push --atomic/);
  t.is(await f.trace(), 'publish 1.1.0\n');
});

test('release automation skips an outdated CI run when master advances', async t => {
  const f = await fixture(t);
  await f.advance();
  const {stdout} = await f.run();
  t.regex(stdout, /Skipping release/);
  t.is(await f.trace(), '');
});

test('release automation resumes a tagged release without bumping again', async t => {
  const f = await fixture(t);
  await f.advance({release: true});
  await f.run();
  t.is(await f.trace(), 'publish 1.1.0\n');
});

test('release automation skips a version already published on a previous attempt', async t => {
  const f = await fixture(t);
  await f.advance({release: true});
  const {stdout} = await f.run(['1.0.0', '1.1.0']);
  t.regex(stdout, /already published/);
  t.is(await f.trace(), '');
});

test('release automation does not resume a tagged commit with untested source changes', async t => {
  const f = await fixture(t);
  await f.advance({release: true, changeSource: true});
  const {stdout} = await f.run();
  t.regex(stdout, /Skipping release/);
  t.is(await f.trace(), '');
});
