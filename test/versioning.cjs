/**
 * Versioning convention tests.
 *
 * Versions have three segments and each segment is one decimal digit. Incrementing the
 * rightmost 9 carries left: 1.0.9 -> 1.1.0, 1.9.9 -> 2.0.0. Multi-digit segments such as
 * 1.0.10 or 0.10.0 are invalid. These tests pin the carry rule, the repository's mirrored
 * version fields, the bump helper and the publish-workflow guard.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

let failures = 0
let checks = 0
const assert = (label, ok, detail) => {
  checks += 1
  console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (ok || detail === undefined ? '' : `  [${detail}]`))
  if (!ok) failures += 1
}
const throws = (fn) => {
  try {
    fn()
    return false
  } catch {
    return true
  }
}

;(async () => {
  const root = path.join(__dirname, '..')
  const scriptUrl = pathToFileURL(path.join(root, 'scripts', 'bump-version.mjs')).href
  const { SINGLE_DIGIT_VERSION, isValidVersion, nextVersion, bumpProject } = await import(scriptUrl)

  assert('the convention pattern accepts 1.0.0', SINGLE_DIGIT_VERSION.test('1.0.0'))
  assert('the convention rejects two-digit segments', !SINGLE_DIGIT_VERSION.test('1.0.10') && !SINGLE_DIGIT_VERSION.test('0.10.0'))
  assert('isValidVersion rejects leading zeros and prefixes', !isValidVersion('1.00.0') && !isValidVersion('v1.0.0') && !isValidVersion('1.0'))

  const cases = [
    ['1.0.0', '1.0.1'],
    ['1.0.8', '1.0.9'],
    ['1.0.9', '1.1.0'],
    ['1.1.9', '1.2.0'],
    ['1.9.9', '2.0.0'],
    ['2.0.9', '2.1.0'],
    ['2.9.9', '3.0.0'],
    ['0.9.9', '1.0.0'],
    ['9.9.8', '9.9.9'],
  ]
  for (const [from, expected] of cases) {
    assert(`bump ${from} -> ${expected}`, nextVersion(from) === expected, nextVersion(from))
  }
  assert('the bump result never contains a multi-digit segment across the full 1.x range', (() => {
    let version = '1.0.0'
    for (let index = 0; index < 9 * 10 * 10 - 1; index += 1) {
      version = nextVersion(version)
      if (!isValidVersion(version)) return false
    }
    return version === '9.9.9'
  })())
  assert('incrementing 9.9.9 is refused instead of producing 10.0.0', throws(() => nextVersion('9.9.9')))
  assert('invalid input is refused by nextVersion', ['1.0.10', '0.10.0', '1.00.0', 'v1.0.0', '1.0'].every((version) => throws(() => nextVersion(version))))

  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const clientSource = fs.readFileSync(path.join(root, 'client', 'client.js'), 'utf8')
  const clientVersion = /const VERSION = '([^']+)'/.exec(clientSource)
  assert('the repository is now version 1.0.0', manifest.version === '1.0.0', manifest.version)
  assert('package.json version uses single-digit segments', isValidVersion(manifest.version))
  assert('the client bundle mirrors the same 1.0.0 version', clientVersion !== null && clientVersion[1] === manifest.version && clientVersion[1] === '1.0.0')
  assert('the current changelog has a 1.0.0 section', /^## 1\.0\.0\s*$/m.test(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')))

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rum-version-'))
  try {
    fs.mkdirSync(path.join(temp, 'client'))
    fs.writeFileSync(path.join(temp, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.9' }, null, 2) + '\n')
    fs.writeFileSync(path.join(temp, 'client', 'client.js'), "const x = 1\n    const VERSION = '1.0.9'\n")
    const first = bumpProject(temp)
    assert('bumpProject updates both files from 1.0.9', first.from === '1.0.9' && first.to === '1.1.0')
    assert('package.json carries 1.1.0 after the bump', JSON.parse(fs.readFileSync(path.join(temp, 'package.json'), 'utf8')).version === '1.1.0')
    assert('client VERSION carries 1.1.0 after the bump', /const VERSION = '1\.1\.0'/.test(fs.readFileSync(path.join(temp, 'client', 'client.js'), 'utf8')))
    const second = bumpProject(temp)
    assert('a second bump moves 1.1.0 -> 1.1.1', second.to === '1.1.1')
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }

  const workflow = fs.readFileSync(path.join(root, '.github', 'workflows', 'publish.yml'), 'utf8')
  assert('the publish workflow rejects multi-digit version segments', workflow.includes('Refuse multi-digit version segments') && workflow.includes("grep -Eq '^[0-9]\\.[0-9]\\.[0-9]$'"))
  assert('the release documentation records the carry rule and bump command', (() => {
    const zh = fs.readFileSync(path.join(root, 'README.md'), 'utf8')
    const en = fs.readFileSync(path.join(root, 'README.en.md'), 'utf8')
    return zh.includes('scripts/bump-version.mjs') && zh.includes('`1.0.9` → `1.1.0`') && en.includes('scripts/bump-version.mjs') && en.includes('`1.0.9` → `1.1.0`')
  })())

  console.log(`\n${checks} checks, ${failures} failed`)
  process.exit(failures === 0 ? 0 : 1)
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
