const {mkdtemp, readFile, rm, stat, utimes, writeFile} = require('fs/promises');
const {tmpdir} = require('os');
const path = require('path');
const test = require('ava').default;
const {execa} = require('execa');
const stripAnsi = require('strip-ansi').default;

const updateNvmrc = require('../src/updatees/nvmrc');

const fixture = async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'update-node-nvmrc-'));
  t.teardown(() => rm(directory, {recursive: true, force: true}));
  return directory;
};

test('preserves numeric pin precision, prefix, and comments across .nvmrc files', async t => {
  const directory = await fixture(t);
  const cases = [
    ['22\n', '24\n'],
    ['v22.2\n', 'v24.3\n'],
    ['22.2.2\n', '24.3.5\n'],
    ['v22.2.2\n', 'v24.3.5\n'],
    [
      '# 22 is the previous major\r\n  22.2  # Node pin\r\n',
      '# 22 is the previous major\r\n  24.3  # Node pin\r\n'
    ],
    ['lts/*\n', 'v24.3.5\n']
  ];
  const files = await Promise.all(
    cases.map(async ([original], index) => {
      const file = path.join(directory, `${index}.nvmrc`);
      await writeFile(file, original);
      return file;
    })
  );
  const missing = path.join(directory, 'missing.nvmrc');

  await updateNvmrc('24.3.5', [...files, missing]);

  t.deepEqual(
    await Promise.all(files.map(file => readFile(file, 'utf8'))),
    cases.map(([, expected]) => expected)
  );
  t.is(await readFile(missing, 'utf8'), 'v24.3.5\n');
});

test('logs dim effective versions and skips writing an unchanged .nvmrc', async t => {
  const directory = await fixture(t);
  const file = path.join(directory, '.nvmrc');
  await writeFile(file, '24.3\n');
  await utimes(file, 1000, 1000);
  const before = await stat(file);

  const {stdout} = await execa(
    process.execPath,
    [
      '-e',
      `require(${JSON.stringify(require.resolve('../src/updatees/nvmrc'))})('24.3.5', ${JSON.stringify(file)})`
    ],
    {env: {FORCE_COLOR: '1'}}
  );

  const after = await stat(file);
  t.is(await readFile(file, 'utf8'), '24.3\n');
  t.is(after.mtimeMs, before.mtimeMs);
  t.is(stripAnsi(stdout), '- Skipped .nvmrc (24.3)');
  t.true(stdout.endsWith('\u001B[2m(24.3)\u001B[22m'));
});
