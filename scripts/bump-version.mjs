/**
 * Bump this plugin's three-part version with single-digit carry.
 *
 * Every segment is one decimal digit (0-9). The rightmost segment increments; when it is
 * already 9 it wraps to 0 and carries one position left:
 *
 *   1.0.0 -> 1.0.1 ... -> 1.0.9 -> 1.1.0 ... -> 1.9.9 -> 2.0.0 ... -> 9.9.9 (last version)
 *
 * Two-digit segments such as 1.0.10 or 0.10.0 are invalid. `9.9.9` is the final version in
 * this scheme because carrying it would need a two-digit major segment.
 *
 * The command updates both `package.json` and the client bundle's mirrored `VERSION`
 * constant. It does not commit or tag; update CHANGELOG.md first, then commit and push the
 * matching `v<version>` tag. The publish workflow rejects multi-digit segments as a final
 * guard.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Three single-digit numeric segments with no leading-zero form. */
export const SINGLE_DIGIT_VERSION = /^(0|[1-9])\.(0|[1-9])\.(0|[1-9])$/

/**
 * Whether a version uses three single-digit numeric segments.
 * @param {unknown} version
 * @returns {boolean}
 */
export function isValidVersion(version) {
  return typeof version === 'string' && SINGLE_DIGIT_VERSION.test(version)
}

/**
 * Compute the next version using decimal carry between single-digit segments.
 * @param {string} version
 * @returns {string}
 */
export function nextVersion(version) {
  if (!isValidVersion(version)) {
    throw new Error(
      `invalid version "${String(version)}": expected three single-digit segments such as 1.0.0`,
    )
  }
  const [major, minor, patch] = version.split('.').map(Number)
  if (patch < 9) return `${major}.${minor}.${patch + 1}`
  if (minor < 9) return `${major}.${minor + 1}.0`
  if (major < 9) return `${major + 1}.0.0`
  throw new Error(
    'cannot bump 9.9.9: all three single-digit segments are already 9, and the next version would need a two-digit major',
  )
}

/**
 * Update `package.json` and `client/client.js` in one project directory.
 * @param {string} root - project root containing both files.
 * @returns {{from: string, to: string}}
 */
export function bumpProject(root) {
  const packagePath = join(root, 'package.json')
  const clientPath = join(root, 'client', 'client.js')
  const packageText = readFileSync(packagePath, 'utf8')
  const manifest = JSON.parse(packageText)
  const from = manifest.version
  const to = nextVersion(from)

  const nextPackageText = packageText.replace(/("version"\s*:\s*")[^"]+(")/, `$1${to}$2`)
  if (JSON.parse(nextPackageText).version !== to) {
    throw new Error('package.json has no replaceable top-level version field')
  }

  const clientText = readFileSync(clientPath, 'utf8')
  const versionLine = /^(    const VERSION = ')[^']+(')$/m
  if (!versionLine.test(clientText)) {
    throw new Error('client/client.js has no replaceable VERSION constant')
  }
  const nextClientText = clientText.replace(versionLine, `$1${to}$2`)
  if (!nextClientText.includes(`const VERSION = '${to}'`)) {
    throw new Error('failed to update the client VERSION constant')
  }

  writeFileSync(packagePath, nextPackageText)
  writeFileSync(clientPath, nextClientText)
  return { from, to }
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href

if (isMain) {
  try {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const { from, to } = bumpProject(root)
    console.log(`${from} -> ${to}`)
    console.log('next: update CHANGELOG.md, commit both version files, then tag and push v' + to)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
