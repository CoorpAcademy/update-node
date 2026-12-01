const {mkdtemp, writeFile, readFile, rm, stat, utimes} = require('fs').promises;
const os = require('os');
const path = require('path');
const test = require('ava').default;
const updateTravis = require('../src/updatees/travis');
const {patchVersionInTravisYaml} = require('../src/updatees/travis');

test('should replace nodejs version', t => {
  const yaml = `language: node_js # dummy travis
node_js:
  - 18.0.0
# This is here to show comment is preserved
anchor: &npm npm
cache: *npm
install: npm ci
script:
  - npm test
`;

  const actual = patchVersionInTravisYaml('18.17.1')(yaml);

  const expected = `language: node_js # dummy travis
node_js:
  - 18.17.1
# This is here to show comment is preserved
anchor: &npm npm
cache: *npm
install: npm ci
script:
  - npm test
`;

  t.is(actual, expected);
});

test('independent stable-major updates each start with fresh YAML offsets', t => {
  const yaml = 'language: node_js\nnode_js:\n  - 22.12.0\n# Preserve this comment\n';
  for (const version of ['22.23.4', '24.22.2', '26.13.0']) {
    t.is(patchVersionInTravisYaml(version)(yaml), yaml.replace('22.12.0', version));
  }
});

test('writes the compatible Node engine matrix and keeps its first entry', t => {
  const yaml = 'language: node_js\nnode_js:\n  - 22.12.0\n  - 20.19.0\nscript: npm test\n';
  t.is(
    patchVersionInTravisYaml(['24.22.2', '26.13.0'])(yaml),
    'language: node_js\nnode_js:\n  - 24.22.2\n  - 26.13.0\nscript: npm test\n'
  );
});

test('turns a scalar Travis version into a matrix when multiple releases are compatible', t => {
  const yaml = 'language: node_js\nnode_js: 22.12.0 # Node runtime\nscript: npm test\n';
  t.is(
    patchVersionInTravisYaml(['22.23.4', '24.22.2'])(yaml),
    'language: node_js\nnode_js: [22.23.4, 24.22.2] # Node runtime\nscript: npm test\n'
  );
});

test('preserves Node.js anchors, aliases, jobs, and comments', t => {
  const yaml =
    'language: node_js\nnode_js: &node_versions\n  - 22.12.0\njobs:\n  include:\n    - node_js: *node_versions\n# Keep this comment\n';
  const updated = patchVersionInTravisYaml(['24.22.2', '26.13.0'])(yaml);
  const parsed = require('yaml').parse(updated);
  t.deepEqual(parsed.node_js, ['24.22.2', '26.13.0']);
  t.deepEqual(parsed.jobs.include[0].node_js, ['24.22.2', '26.13.0']);
  t.true(updated.endsWith('# Keep this comment\n'));
});

test('does not rewrite an unchanged Travis file', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'travis-noop-'));
  t.teardown(() => rm(directory, {recursive: true, force: true}));
  const file = path.join(directory, '.travis.yml');
  const yaml = 'language: node_js\nnode_js:\n  - 24.22.2\n';
  await writeFile(file, yaml);
  const oldTime = new Date('2020-01-01T00:00:00Z');
  await utimes(file, oldTime, oldTime);

  await updateTravis(['24.22.2'], file);

  t.is(await readFile(file, 'utf8'), yaml);
  t.is((await stat(file)).mtimeMs, oldTime.getTime());
});
