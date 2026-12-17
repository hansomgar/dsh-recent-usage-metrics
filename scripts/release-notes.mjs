/**
 * Extract one version's section from CHANGELOG.md, for the GitHub release body.
 *
 * The changelog is the single place a version's changes are written down. The release workflow
 * turns that section into the release notes instead of keeping a second copy in the workflow
 * file, so the two can never disagree.
 *
 * A missing or empty section is an error, not an empty release: publishing a version with no
 * notes would silently lose the one thing this step exists to carry.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/**
 * @param {string} changelog - full CHANGELOG.md text.
 * @param {string} version - version without the leading `v`, e.g. "0.8.8".
 * @returns {string | null} the section body, or null when it is absent or empty.
 */
export function extractReleaseNotes(changelog, version) {
  const wanted = String(version).replace(/^v/, '')
  const lines = changelog.split(/\r?\n/)
  const start = lines.findIndex((line) => {
    const match = /^##\s+v?(\S+)\s*$/.exec(line.trim())
    return match !== null && match[1] === wanted
  })
  if (start < 0) return null

  let end = start + 1
  while (end < lines.length && !/^##\s+/.test(lines[end])) end += 1

  const body = lines.slice(start + 1, end).join('\n').trim()
  return body === '' ? null : body
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href

if (isMain) {
  const version = process.argv[2]
  const out = process.argv[3]
  if (version === undefined) {
    console.error('usage: node scripts/release-notes.mjs <version> [output-file]')
    process.exit(2)
  }
  const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
  const notes = extractReleaseNotes(changelog, version)
  if (notes === null) {
    console.error(`no non-empty "## ${version}" section in CHANGELOG.md`)
    process.exit(1)
  }
  const text = `${notes}\n`
  if (out === undefined) process.stdout.write(text)
  else writeFileSync(out, text)
}