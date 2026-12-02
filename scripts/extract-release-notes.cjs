#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Finds a release section by version.
 *
 * Accepts both heading shapes used by this repository:
 *   ## 3.4.0
 *   ## [3.4.0](https://github.com/.../compare/v3.3.0...v3.4.0) (2026-12-02)
 */
function findReleaseSection(content, version) {
  const escaped = escapeRegExp(version);
  const headingPattern = new RegExp(
    `^##\\s+(?:\\[${escaped}\\]\\([^)]*\\)|${escaped})(?:\\s+[^\\n]*)?$`,
    'm',
  );
  const headingMatch = content.match(headingPattern);
  if (!headingMatch) {
    return null;
  }

  const startIndex = headingMatch.index;
  const afterHeadingIndex = startIndex + headingMatch[0].length;
  const rest = content.slice(afterHeadingIndex);

  const nextHeadingPattern = /^##\s+/m;
  const nextHeadingMatch = nextHeadingPattern.exec(rest);
  const sectionEnd = nextHeadingMatch ? afterHeadingIndex + nextHeadingMatch.index : content.length;

  const section = content.slice(startIndex, sectionEnd).trim();
  return section || null;
}

function readFirstExisting(paths) {
  for (const candidate of paths) {
    if (fs.existsSync(candidate)) {
      return { path: candidate, content: fs.readFileSync(candidate, 'utf8') };
    }
  }
  return null;
}

function main() {
  const rawVersionArg = process.argv[2];
  let version = rawVersionArg;

  if (!version) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
      version = pkg.version;
    } catch {
      // ignore
    }
  }

  if (!version) {
    console.error('Unable to determine version. Provide one explicitly, e.g., node scripts/extract-release-notes.cjs 1.5.3');
    process.exit(1);
  }

  version = version.replace(/^v/i, '');

  /*
   * Prefer the curated release notes, then fall back to the CHANGELOG. The old
   * version only read RELEASE_NOTES.md, so a version documented in CHANGELOG
   * produced the placeholder body "No detailed release notes were found".
   */
  const sources = [
    path.join(process.cwd(), 'docs', 'release-notes', 'RELEASE_NOTES.md'),
    path.join(process.cwd(), 'CHANGELOG.md'),
  ].filter((candidate) => fs.existsSync(candidate));

  if (sources.length === 0) {
    console.error('No release notes source found (docs/release-notes/RELEASE_NOTES.md or CHANGELOG.md)');
    process.exit(1);
  }

  for (const source of sources) {
    const section = findReleaseSection(fs.readFileSync(source, 'utf8'), version);
    if (section) {
      process.stdout.write(`${section.trim()}\n`);
      return;
    }
  }

  console.warn(`No release notes section found for version ${version}.`);
  process.stdout.write(`## ${version}\n\nNo detailed release notes were found. Please refer to the CHANGELOG.\n`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`Failed to extract release notes: ${error.message}`);
    process.exit(1);
  }
}

module.exports = {
  findReleaseSection,
};