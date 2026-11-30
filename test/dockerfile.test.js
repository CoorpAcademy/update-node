const {execFile} = require('child_process');
const {mkdtemp, readFile, rm, stat, utimes, writeFile} = require('fs/promises');
const {tmpdir} = require('os');
const path = require('path');
const {promisify} = require('util');
const test = require('ava').default;
const stripAnsi = require('strip-ansi').default;

const exec = promisify(execFile);
const updater = require.resolve('../src/updatees/dockerfile');
const update = async file => {
  const {stdout} = await exec(
    process.execPath,
    [
      '-e',
      `require(${JSON.stringify(updater)})('24.3.5', ${JSON.stringify(file)}).catch(error => {
      console.error(error);
      process.exitCode = 1;
    });`
    ],
    {env: {...process.env, FORCE_COLOR: '1'}}
  );
  return stdout.trimEnd();
};

const fixture = async (t, name, content) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'update-node-dockerfile-'));
  t.teardown(() => rm(directory, {recursive: true, force: true}));
  const file = path.join(directory, name);
  await writeFile(file, content);
  return file;
};

test('updates every Node stage at its original tag precision', async t => {
  const stages = [
    ['FROM node:22 AS base', 'FROM node:24 AS base'],
    ['FROM node:22.2', 'FROM node:24.3'],
    ['FROM node:22-x', 'FROM node:24-x'],
    ['FROM node:22-alpine', 'FROM node:24-alpine'],
    [
      '  from --platform=$BUILDPLATFORM node:22.2-alpine AS build',
      '  from --platform=$BUILDPLATFORM node:24.3-alpine AS build'
    ],
    ['FROM node:22.2.2-alpine', 'FROM node:24.3.5-alpine'],
    ['FROM node:22.2.2', 'FROM node:24.3.5'],
    ['FROM base AS release'],
    ['FROM other/node:22.2.2-alpine'],
    ['FROM node:alpine'],
    ['# FROM node:22.2.2'],
    ['RUN echo "FROM node:22.2.2"']
  ];
  const content = `${stages.map(([before]) => before).join('\r\n')}\r\n`;
  const expected = `${stages.map(([before, after = before]) => after).join('\r\n')}\r\n`;
  const file = await fixture(t, 'Dockerfile', content);

  const log = await update(file);

  t.is(await readFile(file, 'utf8'), expected);
  t.is(stripAnsi(log), '- Write Dockerfile (24, 24.3, 24.3.5)');
  t.true(log.endsWith('\u001B[2m(24, 24.3, 24.3.5)\u001B[22m'));
});

test('updates an array of Dockerfiles and logs each file’s target precision', async t => {
  const first = await fixture(
    t,
    'Dockerfile',
    'FROM node:22-alpine AS base\nFROM base AS release\n'
  );
  const second = await fixture(t, 'Dockerfile.worker', 'FROM node:22.2-alpine\n');

  const log = await update([first, second]);

  t.is(await readFile(first, 'utf8'), 'FROM node:24-alpine AS base\nFROM base AS release\n');
  t.is(await readFile(second, 'utf8'), 'FROM node:24.3-alpine\n');
  t.deepEqual(stripAnsi(log).split('\n').sort(), [
    '- Write Dockerfile (24)',
    '- Write Dockerfile.worker (24.3)'
  ]);
});

const multiStageDockerfile = (buildTag, testTag) => `FROM node:${buildTag} AS build
WORKDIR /app
COPY . .
RUN npm run build

FROM node:${testTag} AS test
WORKDIR /app
COPY --from=build /app .
RUN npm test

FROM nginx:1.27.4-alpine AS release
COPY --from=build /app/dist /usr/share/nginx/html
`;

test('upgrades the Node stages of a multi-stage Dockerfile and leaves the release image intact', async t => {
  const file = await fixture(t, 'Dockerfile', multiStageDockerfile('22-alpine', '22.2-alpine'));

  const log = await update(file);

  t.is(await readFile(file, 'utf8'), multiStageDockerfile('24-alpine', '24.3-alpine'));
  t.is(stripAnsi(log), '- Write Dockerfile (24, 24.3)');
});

for (const {content, log} of [
  {
    content: 'FROM node:24-alpine\nFROM base AS release\n',
    log: '- Skipped Dockerfile (24)'
  },
  {content: 'FROM nginx:1.27.4-alpine\n', log: '- Skipped Dockerfile'}
]) {
  test(`skips writing an unchanged Dockerfile containing ${content.split('\n')[0]}`, async t => {
    const file = await fixture(t, 'Dockerfile', content);
    await utimes(file, 1000, 1000);
    const {mtimeMs} = await stat(file);

    const output = await update(file);
    const after = await stat(file);

    t.is(await readFile(file, 'utf8'), content);
    t.is(after.mtimeMs, mtimeMs);
    t.is(stripAnsi(output), log);
  });
}
