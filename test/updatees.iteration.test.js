const {execFile} = require('child_process');
const {promisify} = require('util');
const test = require('ava').default;
const stripAnsi = require('strip-ansi').default;

const exec = promisify(execFile);
const fixtures = [
  {name: 'nvmrc', file: '.nvmrc', content: 'v22.12.0\n'},
  {name: 'dockerfile', file: 'Dockerfile', content: 'FROM node:22.12.0\n'},
  {name: 'travis', file: '.travis.yml', content: 'node_js:\n  - 22.12.0\n'},
  {
    name: 'serverless',
    file: 'serverless.yml',
    content: 'provider:\n  runtime: nodejs22.x\nfunctions:\n  api:\n    handler: index.handler\n'
  },
  {name: 'package', file: 'package.json', content: JSON.stringify({engines: {node: '>=22.12.0'}})}
];

for (const {name, file, content} of fixtures) {
  test(`${name} logs versioned file writes and waits for them before reporting a failure`, async t => {
    const modulePath = require.resolve(`../src/updatees/${name}`);
    const {stdout} = await exec(process.execPath, [
      '-e',
      `
      const fs = require('fs').promises;
      const events = [];
      const failure = () => Promise.reject(new Error('bad file'));
      fs.readFile = file => file === 'bad' ? failure() : Promise.resolve(${JSON.stringify(content)});
      fs.writeFile = file => file === 'bad' ? failure() : new Promise(resolve => {
        setTimeout(() => { events.push('write finished'); resolve(); }, 50);
      });
      const exported = require(${JSON.stringify(modulePath)});
      const files = ['bad', ${JSON.stringify(file)}];
      const update = ${name === 'package' ? "exported.updatePackageEngines('24.10.3', '11.6.0', files)" : "exported('24.10.3', files)"};
      update.then(() => { console.error('Expected a failure'); process.exitCode = 1; })
        .catch(() => { events.push('error reported'); console.log('EVENTS:' + JSON.stringify(events)); });
    `
    ], {env: {...process.env, FORCE_COLOR: '1'}});
    const [progress, result] = stdout.trimEnd().split('\n');
    t.is(stripAnsi(progress), `- Write ${file} (24.10.3)`);
    t.true(progress.endsWith('\u001b[2m(24.10.3)\u001b[22m'));
    const events = JSON.parse(result.slice('EVENTS:'.length));
    t.deepEqual(events, ['write finished', 'error reported']);
  });
}
