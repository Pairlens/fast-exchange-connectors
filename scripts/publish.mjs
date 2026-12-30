// Publishes the version in package.json, unless npm has it already.
//
//   node scripts/publish.mjs --dry-run    says what it would do
//
// Runs in .github/workflows/publish.yml, which npm trusts to publish this
// package. npm can only trust a workflow with a package it knows, so the very
// first version went up by hand (docs/RELEASING.md).

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const isDryRun = process.argv.includes('--dry-run')
const { name, version } = JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
)

function stop(why) {
  console.error(why)
  process.exit(1)
}

const { GITHUB_REF_TYPE: refType, GITHUB_REF_NAME: tag } = process.env
if (refType === 'tag' && tag !== `v${version}`) {
  stop(`The tag is ${tag}, the package is at ${version}.`)
}

const answer = await fetch(`https://registry.npmjs.org/${name}`, {
  headers: { accept: 'application/vnd.npm.install-v1+json' },
})
if (answer.status === 404) {
  stop(
    `npm does not know ${name} yet. Nothing was published. ` +
      'See docs/RELEASING.md, "The very first version".',
  )
}
if (!answer.ok) stop(`npm answers ${answer.status} about ${name}`)

// 0.2.0-beta.1 must not become what `npm install` gives everybody.
const channel = version.includes('-') ? 'next' : 'latest'
const { versions } = await answer.json()
if (version in versions) {
  console.log(`${name} ${version} is already there`)
} else {
  console.log(`${name} ${version} -> ${channel}`)
  if (!isDryRun) {
    execFileSync(
      'npm',
      ['publish', '--provenance', '--access', 'public', '--tag', channel],
      { cwd: new URL('..', import.meta.url), stdio: 'inherit' },
    )
  }
}
