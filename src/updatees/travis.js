const path = require('path');
const {
  promises: {readFile, writeFile}
} = require('fs');
const c = require('chalk').default;
const _ = require('lodash/fp');
const YAML = require('yaml');
const pMap = require('p-map').default;

const patchVersionInTravisYaml = nodeVersions => yamlString => {
  const versions = _.castArray(nodeVersions);
  if (versions.length === 0) return yamlString;
  const document = YAML.parseDocument(yamlString);
  if (document.errors.length > 0 || !YAML.isMap(document.contents))
    throw new Error('Travis config file seems not be a valid yaml');
  const value = document.get('node_js', true);
  if (!value) return yamlString;

  const replaceValue = ([start, end], replacement) =>
    yamlString.slice(0, start) + replacement + yamlString.slice(end);
  if (YAML.isSeq(value) && !Array.isArray(nodeVersions) && value.items[0])
    return replaceValue(value.items[0].range, versions[0]);

  const [valueStart, valueEnd] = value.range;
  if (YAML.isSeq(value) && !value.flow) {
    const lineBreak = yamlString.includes('\r\n') ? '\r\n' : '\n';
    const indent = ' '.repeat(valueStart - yamlString.lastIndexOf('\n', valueStart - 1) - 1);
    const ending = yamlString[valueEnd - 1] === '\n' ? lineBreak : '';
    return replaceValue(value.range, `- ${versions.join(`${lineBreak}${indent}- `)}${ending}`);
  }
  const rendered =
    versions.length === 1 && !YAML.isSeq(value) ? versions[0] : `[${versions.join(', ')}]`;
  return replaceValue(value.range, valueStart === valueEnd ? ` ${rendered}` : rendered);
};

const updateTravis = async (nodeVersion, travis) => {
  if (_.isArray(travis))
    return pMap(travis, t => updateTravis(nodeVersion, t), {stopOnError: false});

  if (!travis || !nodeVersion) return;

  const original = await readFile(travis, 'utf8');
  const updated = patchVersionInTravisYaml(nodeVersion)(original);
  if (updated === original) return;
  await writeFile(travis, updated, 'utf8');
  process.stdout.write(
    `- Write ${c.bold.dim(path.basename(travis))} ${c.dim(`(${_.castArray(nodeVersion).join(', ')})`)}\n`
  );
};

module.exports = updateTravis;
module.exports.patchVersionInTravisYaml = patchVersionInTravisYaml;
