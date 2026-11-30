const path = require('path');
const {
  promises: {readFile, writeFile}
} = require('fs');
const c = require('chalk').default;
const pMap = require('p-map').default;

const updateDockerfile = async (node, dockerfile) => {
  if (Array.isArray(dockerfile))
    return pMap(dockerfile, d => updateDockerfile(node, d), {stopOnError: false});

  if (!dockerfile || !node) return;

  const dockerFile = await readFile(dockerfile, 'utf8');
  const targetParts = node.split('.');
  const versions = new Set();
  const newDockerFile = dockerFile.replaceAll(
    /^([ \t]*FROM[ \t]+(?:--platform=\S+[ \t]+)?node:)(\d+(?:\.\d+){0,2})([\w.-]*)(?=[ \t]|$)/gim,
    (_, prefix, version, suffix) => {
      const target = targetParts.slice(0, version.split('.').length).join('.');
      versions.add(target);
      return `${prefix}${target}${suffix}`;
    }
  );

  const changed = newDockerFile !== dockerFile;
  if (changed) await writeFile(dockerfile, newDockerFile, 'utf8');
  const versionSuffix = versions.size > 0 ? ` ${c.dim(`(${[...versions].join(', ')})`)}` : '';
  process.stdout.write(
    `- ${changed ? 'Write' : 'Skipped'} ${c.dim.bold(path.basename(dockerfile))}${versionSuffix}\n`
  );
};

module.exports = updateDockerfile;
