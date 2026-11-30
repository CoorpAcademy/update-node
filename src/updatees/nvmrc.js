const path = require('path');
const {
  promises: {readFile, writeFile}
} = require('fs');
const c = require('chalk').default;
const _ = require('lodash/fp');
const pMap = require('p-map').default;

const NUMERIC_PIN = /^([ \t]*v?)(\d+(?:\.\d+){0,2})(?=[ \t]*(?:#|$))/m;

const updateNvmrc = async (node, nvmrc) => {
  if (_.isArray(nvmrc)) return pMap(nvmrc, u => updateNvmrc(node, u), {stopOnError: false});

  if (!nvmrc || !node) return;

  const content = await readFile(nvmrc, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  const pin = content.match(NUMERIC_PIN);
  const target = pin ? node.split('.').slice(0, pin[2].split('.').length).join('.') : node;
  const updated = pin ? content.replace(NUMERIC_PIN, `${pin[1]}${target}`) : `v${target}\n`;
  const changed = updated !== content;

  if (changed) await writeFile(nvmrc, updated, 'utf8');
  process.stdout.write(
    `- ${changed ? 'Write' : 'Skipped'} ${c.bold.dim(path.basename(nvmrc))} ${c.dim(`(${target})`)}\n`
  );
};

module.exports = updateNvmrc;
