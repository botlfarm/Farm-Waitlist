import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function parseSemverTuple(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(version ?? '').trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareSemver(a, b) {
  const ta = parseSemverTuple(a);
  const tb = parseSemverTuple(b);
  if (!ta || !tb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (ta[i] !== tb[i]) return ta[i] - tb[i];
  }
  return 0;
}

/**
 * Extracts the add-on version string from `farm-waitlist/config.yaml`.
 */
export function readAddonVersion(configYamlText) {
  const match = /^version:\s*["']?([^"'\r\n#]+?)["']?\s*(?:#.*)?$/m.exec(configYamlText);
  return match ? match[1].trim() : null;
}

/**
 * Updates the `version:` line in `farm-waitlist/config.yaml` while preserving quotes & formatting.
 */
export function writeAddonVersionText(configYamlText, nextVersion) {
  return configYamlText.replace(
    /^(version:\s*)(["']?)([^"'\r\n#]+?)\2(\s*(?:#.*)?)$/m,
    (_m, prefix, quote, _old, suffix) => {
      const q = quote || '"';
      return `${prefix}${q}${nextVersion}${q}${suffix}`;
    }
  );
}

/**
 * Increments the patch component of a semantic version string (e.g. "1.0.8" -> "1.0.9").
 */
export function bumpPatchVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(.*)$/.exec(version.trim());
  if (!match) {
    throw new Error(`Cannot auto-bump non-semver version "${version}"`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]) + 1;
  return `${major}.${minor}.${patch}`;
}

/**
 * Lists all semver git tags in `rootDir` (sorted ascending by semver).
 */
export function listGitSemverTags(rootDir) {
  try {
    const raw = execSync('git tag -l', {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return raw
      .split(/\r?\n/)
      .map((t) => t.trim())
      .filter((t) => parseSemverTuple(t) !== null)
      .sort(compareSemver);
  } catch {
    return [];
  }
}

/**
 * Checks whether `v<version>` (or `<version>`) already exists as a git tag in `rootDir`.
 */
export function gitTagExists(rootDir, version) {
  try {
    execSync(`git rev-parse -q --verify "refs/tags/v${version}"`, {
      cwd: rootDir,
      stdio: 'ignore',
    });
    return true;
  } catch {
    try {
      execSync(`git rev-parse -q --verify "refs/tags/${version}"`, {
        cwd: rootDir,
        stdio: 'ignore',
      });
      return true;
    } catch {
      return false;
    }
  }
}

function normalizeBulletForDedup(line) {
  return line
    .trim()
    .replace(/^[-*]\s+/, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Splits a timestamped `CHANGELOG.md` into ordered top-level `## ...` sections.
 */
export function parseChangelogSections(changelogText) {
  const normalized = (changelogText ?? '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const sections = [];
  let current = null;

  for (const rawLine of lines) {
    const headingMatch = /^##\s+(.+?)\s*$/.exec(rawLine);
    if (headingMatch) {
      if (current) {
        current.body = current.lines.join('\n').trim();
        sections.push({ heading: current.heading, body: current.body });
      }
      current = { heading: headingMatch[1].trim(), lines: [] };
      continue;
    }
    if (current) {
      current.lines.push(rawLine.replace(/\s+$/, ''));
    }
  }

  if (current) {
    current.body = current.lines.join('\n').trim();
    sections.push({ heading: current.heading, body: current.body });
  }

  return sections.filter((s) => s.body.length > 0);
}

/**
 * Extracts newly added changelog notes by comparing the current `CHANGELOG.md` against
 * the version of `CHANGELOG.md` at the previous release tag (strictly read-only).
 * - If `previousChangelogText` is provided, keeps only bullets/sections not already present
 *   in `previousChangelogText`.
 * - If `previousChangelogText` is empty/unavailable, returns the latest top section.
 */
export function extractReleaseNotesFromChangelog(currentChangelogText, previousChangelogText = '') {
  const currentSections = parseChangelogSections(currentChangelogText);
  if (currentSections.length === 0) {
    return '';
  }

  if (!previousChangelogText || !previousChangelogText.trim()) {
    const top = currentSections[0];
    return `## ${top.heading}\n\n${top.body}`.trim();
  }

  const prevBullets = new Set();
  for (const line of previousChangelogText.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*[-*]\s+/.test(line)) {
      const key = normalizeBulletForDedup(line);
      if (key) prevBullets.add(key);
    }
  }

  const addedBlocks = [];
  for (const section of currentSections) {
    const subSections = [];
    let currentSubheading = null;
    let currentLines = [];

    const flushSub = () => {
      const kept = currentLines.filter((l) => l.trim().length > 0);
      if (kept.length > 0) {
        subSections.push(
          currentSubheading ? `${currentSubheading}\n\n${kept.join('\n')}` : kept.join('\n')
        );
      }
      currentLines = [];
    };

    for (const line of section.body.split('\n')) {
      const trimmed = line.trim();
      if (/^###\s+/.test(trimmed)) {
        flushSub();
        currentSubheading = trimmed;
        continue;
      }
      if (/^\s*[-*]\s+/.test(line)) {
        const key = normalizeBulletForDedup(line);
        if (key && !prevBullets.has(key)) {
          prevBullets.add(key);
          currentLines.push(line);
        }
      }
    }
    flushSub();

    if (subSections.length > 0) {
      addedBlocks.push(`## ${section.heading}\n\n${subSections.join('\n\n')}`);
    }
  }

  return addedBlocks.join('\n\n').trim();
}

/**
 * Reads `CHANGELOG.md` from the latest git semver tag (strictly read-only).
 */
function readChangelogAtTag(rootDir, tag) {
  if (!tag) return '';
  try {
    return execSync(`git show "${tag}:CHANGELOG.md"`, {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return '';
  }
}

/**
 * Fallback: builds a `### Changes` bullet list from git commits since the last tag
 * when `CHANGELOG.md` has no new bullets since the previous release tag.
 */
export function collectGitFallbackNotes(rootDir) {
  try {
    let range = 'HEAD';
    try {
      const lastTag = execSync('git describe --tags --abbrev=0', {
        cwd: rootDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (lastTag) {
        range = `${lastTag}..HEAD`;
      }
    } catch {
      // No prior tags — inspect recent commits
    }

    const raw = execSync(`git log ${range} --no-merges --pretty=format:%s`, {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const bullets = raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !/\[skip ci\]/i.test(s) && !/^chore\(release\):/i.test(s))
      .map((s) => `- ${s}`);

    if (bullets.length > 0) {
      return `### Changes\n\n${bullets.join('\n')}`;
    }
  } catch {
    // Non-git environment or git unavailable
  }
  return '### Changes\n\n- Maintenance release.';
}

/**
 * Resolves the target release version without modifying any files on disk.
 * Uses `farm-waitlist/config.yaml` and existing git tags only (`CHANGELOG.md` is timestamped
 * and never parsed or mutated for version numbers).
 */
export function resolveNextReleaseVersion(options = {}) {
  const rootDir = options.rootDir ?? process.cwd();
  const autoBump = Boolean(options.autoBump);
  const existingTags = Array.isArray(options.existingTags)
    ? [...options.existingTags].filter((t) => parseSemverTuple(t) !== null).sort(compareSemver)
    : typeof options.hasTag === 'function'
      ? []
      : listGitSemverTags(rootDir);

  const hasTag =
    typeof options.hasTag === 'function'
      ? options.hasTag
      : (ver) =>
          existingTags.some((t) => t.replace(/^v/, '') === ver) || gitTagExists(rootDir, ver);

  const configPath = path.join(rootDir, 'farm-waitlist', 'config.yaml');
  if (!fs.existsSync(configPath)) {
    throw new Error(`Missing Home Assistant add-on config at ${configPath}`);
  }
  const configYamlRaw = fs.readFileSync(configPath, 'utf8');
  const configVersion = readAddonVersion(configYamlRaw);
  if (!configVersion) {
    throw new Error(`Could not parse version from ${configPath}`);
  }

  const highestTagRaw = existingTags.length > 0 ? existingTags[existingTags.length - 1] : null;
  const highestTagVersion = highestTagRaw ? highestTagRaw.replace(/^v/, '') : null;

  let version = configVersion;
  if (highestTagVersion && compareSemver(highestTagVersion, version) > 0) {
    version = highestTagVersion;
  }

  const alreadyReleased = hasTag(version);
  let autoBumped = false;

  if (alreadyReleased && autoBump) {
    let guard = 0;
    while (hasTag(version) && guard < 100) {
      version = bumpPatchVersion(version);
      guard += 1;
    }
    autoBumped = true;
  } else if (version !== configVersion && autoBump) {
    autoBumped = true;
  }

  return {
    version,
    configVersion,
    highestTag: highestTagRaw,
    autoBumped: autoBumped || version !== configVersion,
    alreadyReleased,
    configYamlRaw,
  };
}

/**
 * Bumps ONLY `farm-waitlist/config.yaml` to the next semver release version and writes
 * extracted GitHub Release notes to `notesOutPath` (when provided).
 *
 * IMPORTANT: Strictly NEVER modifies `CHANGELOG.md`, `farm-waitlist/CHANGELOG.md`, or
 * `package.json`, keeping changelogs 100% owned by the workspace so GitHub ↔ workspace
 * syncing never collides on changelog edits.
 */
export function releaseChangelog(options = {}) {
  const rootDir = options.rootDir ?? process.cwd();
  const autoBump = Boolean(options.autoBump);

  const configPath = path.join(rootDir, 'farm-waitlist', 'config.yaml');
  const rootChangelogPath = path.join(rootDir, 'CHANGELOG.md');

  const resolved = resolveNextReleaseVersion(options);
  const { version, autoBumped, alreadyReleased, highestTag, configYamlRaw } = resolved;

  if (alreadyReleased && !autoBump) {
    return { released: false, autoBumped: false, version, notes: '' };
  }

  if (autoBumped) {
    fs.writeFileSync(configPath, writeAddonVersionText(configYamlRaw, version), 'utf8');
  }

  const currentChangelog = fs.existsSync(rootChangelogPath)
    ? fs.readFileSync(rootChangelogPath, 'utf8')
    : '';
  const previousChangelog =
    typeof options.previousChangelogText === 'string'
      ? options.previousChangelogText
      : readChangelogAtTag(rootDir, highestTag);

  let sectionBody = extractReleaseNotesFromChangelog(currentChangelog, previousChangelog);
  if (!sectionBody) {
    sectionBody =
      typeof options.fallbackNotes === 'string' && options.fallbackNotes.trim()
        ? options.fallbackNotes.trim()
        : collectGitFallbackNotes(rootDir);
  }

  if (options.notesOutPath) {
    fs.writeFileSync(options.notesOutPath, `${sectionBody.trim()}\n`, 'utf8');
  }

  return { released: true, autoBumped, version, notes: sectionBody.trim() };
}

// CLI entrypoint
const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  const args = process.argv.slice(2);
  let notesOutPath;
  let autoBump = false;
  let resolveOnly = false;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--auto-bump') {
      autoBump = true;
    } else if (args[i] === '--resolve-version') {
      resolveOnly = true;
    } else if (args[i] === '--notes-out' && args[i + 1]) {
      notesOutPath = args[i + 1];
      i += 1;
    }
  }

  if (resolveOnly) {
    const { version } = resolveNextReleaseVersion({ autoBump });
    process.stdout.write(`${version}\n`);
  } else {
    const result = releaseChangelog({ notesOutPath, autoBump });
    if (result.released) {
      console.log(
        `${result.autoBumped ? 'Auto-bumped farm-waitlist/config.yaml to' : 'Prepared release'} v${result.version} (CHANGELOG.md left untouched)`
      );
    } else {
      console.log(`v${result.version} is already tagged — no version bump performed.`);
    }
  }
}
