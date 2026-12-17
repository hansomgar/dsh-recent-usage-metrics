// Release-note extraction and the release step that consumes it.
//
// The workflow attaches the CHANGELOG section for the tag to the GitHub Release. These checks
// pin the two properties that make that safe: the notes come from the changelog (one source),
// and a missing or empty section fails instead of publishing an empty release.

const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

let failures = 0
const check = (label, ok, detail) => {
  if (ok) {
    console.log('PASS  ' + label)
  } else {
    failures += 1
    console.log('FAIL  ' + label + (detail === undefined ? '' : ' — ' + detail))
  }
}

const root = path.join(__dirname, '..')

;(async () => {
  const { extractReleaseNotes } = await import(pathToFileURL(path.join(root, 'scripts', 'release-notes.mjs')).href)
  const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version

  const current = extractReleaseNotes(changelog, version)
  check('the current version has release notes', typeof current === 'string' && current.length > 0)
  check('those notes are the changelog bullets, not the heading', current !== null && !/^##\s/.test(current) && current.includes('- '))

  check(
    'a v-prefixed version is accepted',
    extractReleaseNotes('## v1.2.3\n\n- did a thing\n', '1.2.3') === '- did a thing',
    JSON.stringify(extractReleaseNotes('## v1.2.3\n\n- did a thing\n', '1.2.3')),
  )
  check('an absent version is not silently empty', extractReleaseNotes('## 1.0.0\n\n- x\n', '2.0.0') === null)
  check('an empty section is rejected too', extractReleaseNotes('## 1.0.0\n\n## 0.9.0\n\n- x\n', '1.0.0') === null)
  check(
    'a section stops at the next heading',
    extractReleaseNotes('## 1.0.0\n\n- one\n\n## 0.9.0\n\n- old\n', '1.0.0') === '- one',
  )

  const workflow = fs.readFileSync(path.join(root, '.github', 'workflows', 'publish.yml'), 'utf8')
  check('the workflow builds notes from the changelog', /node scripts\/release-notes\.mjs/.test(workflow))
  check('it creates a GitHub release for the tag', /gh release create "\$GITHUB_REF_NAME"/.test(workflow))
  check('a re-run updates the existing release instead of failing', /gh release edit "\$GITHUB_REF_NAME"/.test(workflow))
  check('the release step has write access to contents', /contents:\s*write/.test(workflow))
  check('trusted publishing keeps its OIDC permission', /id-token:\s*write/.test(workflow))

  if (failures > 0) {
    console.log(`\n${failures} check(s) failed`)
    process.exit(1)
  }
  console.log('\nall checks passed')
})()