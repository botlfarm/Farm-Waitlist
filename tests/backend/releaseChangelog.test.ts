import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  bumpPatchVersion,
  compareSemver,
  extractReleaseNotesFromChangelog,
  parseChangelogSections,
  readAddonVersion,
  releaseChangelog,
  resolveNextReleaseVersion,
  writeAddonVersionText,
} from '../../scripts/release-changelog.mjs';

const tmpDirs: string[] = [];

function createTempRepo(version: string, changelog: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-waitlist-changelog-'));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'farm-waitlist'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'farm-waitlist', 'config.yaml'),
    `name: Farm Waitlist\nversion: "${version}"\nslug: farm-waitlist\n`,
    'utf8'
  );
  fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), changelog, 'utf8');
  fs.writeFileSync(path.join(dir, 'farm-waitlist', 'CHANGELOG.md'), changelog, 'utf8');
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'farm-waitlist', version: '1.0.8' }, null, 2) + '\n',
    'utf8'
  );
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Timestamped Changelog & Version-Only CI Release Pipeline', () => {
  it('covers version parsing, updating, semver comparison, and patch bumping helpers', () => {
    const yaml = `name: Farm Waitlist\nversion: "1.0.8"\nslug: farm-waitlist\n`;
    expect(readAddonVersion(yaml)).toBe('1.0.8');
    expect(readAddonVersion('name: No Version')).toBeNull();
    expect(writeAddonVersionText(yaml, '1.0.9')).toContain('version: "1.0.9"');
    expect(bumpPatchVersion('1.0.8')).toBe('1.0.9');
    expect(() => bumpPatchVersion('not-semver')).toThrow(/non-semver/i);

    expect(compareSemver('1.0.9', '1.0.10')).toBeLessThan(0);
    expect(compareSemver('v1.2.0', '1.1.9')).toBeGreaterThan(0);
    expect(compareSemver('1.0.8', 'v1.0.8')).toBe(0);
  });

  it('parses timestamped changelog sections and extracts only newly added bullets since the prior release tag', () => {
    const prevChangelog = `# Changelog

All notable changes to Farm Waitlist are documented in this file by timestamp.

## 2026-11-26

### Fixed

- Backup restore reliability
`;
    const currChangelog = `# Changelog

All notable changes to Farm Waitlist are documented in this file by timestamp.

## 2026-11-28 08:30

### Added

- Per-item tracking and public display granularity

### Fixed

- Live drag-and-drop preview accuracy

## 2026-11-26

### Fixed

- Backup restore reliability
`;

    const sections = parseChangelogSections(currChangelog);
    expect(sections).toHaveLength(2);
    expect(sections[0].heading).toBe('2026-11-28 08:30');
    expect(sections[1].heading).toBe('2026-11-26');

    const diffNotes = extractReleaseNotesFromChangelog(currChangelog, prevChangelog);
    expect(diffNotes).toContain('## 2026-11-28 08:30');
    expect(diffNotes).toContain('- Per-item tracking and public display granularity');
    expect(diffNotes).toContain('- Live drag-and-drop preview accuracy');
    expect(diffNotes).not.toContain('Backup restore reliability');

    // When no previous changelog exists, extracts only the latest timestamp section
    const topOnly = extractReleaseNotesFromChangelog(currChangelog, '');
    expect(topOnly).toContain('## 2026-11-28 08:30');
    expect(topOnly).not.toContain('## 2026-11-26');
  });

  it('bumps ONLY farm-waitlist/config.yaml on release and NEVER modifies CHANGELOG.md, farm-waitlist/CHANGELOG.md, or package.json', () => {
    const prevChangelog = `# Changelog

## 2026-11-26

### Fixed

- Older fix
`;
    const currChangelog = `# Changelog

## 2026-11-28 08:30

### Added

- New granularity controls

## 2026-11-26

### Fixed

- Older fix
`;
    const dir = createTempRepo('1.0.8', currChangelog);
    const beforePkg = fs.readFileSync(path.join(dir, 'package.json'), 'utf8');
    const notesOutPath = path.join(dir, 'release-notes.md');

    const result = releaseChangelog({
      rootDir: dir,
      notesOutPath,
      autoBump: true,
      existingTags: ['v1.0.7', 'v1.0.8'],
      previousChangelogText: prevChangelog,
    });

    expect(result.released).toBe(true);
    expect(result.autoBumped).toBe(true);
    expect(result.version).toBe('1.0.9');

    // ONLY farm-waitlist/config.yaml is bumped
    const updatedConfig = fs.readFileSync(path.join(dir, 'farm-waitlist', 'config.yaml'), 'utf8');
    expect(readAddonVersion(updatedConfig)).toBe('1.0.9');

    // CHANGELOG.md, farm-waitlist/CHANGELOG.md, and package.json remain byte-for-byte untouched!
    expect(fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8')).toBe(currChangelog);
    expect(fs.readFileSync(path.join(dir, 'farm-waitlist', 'CHANGELOG.md'), 'utf8')).toBe(
      currChangelog
    );
    expect(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).toBe(beforePkg);

    // GitHub Release notes contain only the newly added timestamped entry
    const notesOut = fs.readFileSync(notesOutPath, 'utf8');
    expect(notesOut).toContain('## 2026-11-28 08:30');
    expect(notesOut).toContain('- New granularity controls');
    expect(notesOut).not.toContain('Older fix');
  });

  it('self-heals past the highest git tag even if config.yaml is behind existing tags', () => {
    const dir = createTempRepo('1.0.8', '# Changelog\n\n## 2026-11-28 09:00\n\n- Fresh change\n');

    const resolved = resolveNextReleaseVersion({
      rootDir: dir,
      autoBump: true,
      existingTags: ['v1.0.8', 'v1.0.9', 'v1.0.10'],
    });
    expect(resolved.version).toBe('1.0.11');
    expect(resolved.autoBumped).toBe(true);
  });

  it('respects a manual minor/major bump in config.yaml when that tag does not yet exist', () => {
    const dir = createTempRepo('1.1.0', '# Changelog\n\n## 2026-11-28 09:00\n\n- Major feature\n');

    const result = releaseChangelog({
      rootDir: dir,
      autoBump: true,
      existingTags: ['v1.0.8', 'v1.0.9'],
    });
    expect(result.released).toBe(true);
    expect(result.autoBumped).toBe(false);
    expect(result.version).toBe('1.1.0');
  });

  it('falls back cleanly when CHANGELOG.md has no new entries since the previous release tag', () => {
    const unchanged = `# Changelog\n\n## 2026-11-26\n\n- Already shipped\n`;
    const dir = createTempRepo('1.0.8', unchanged);

    const result = releaseChangelog({
      rootDir: dir,
      autoBump: true,
      existingTags: ['v1.0.8'],
      previousChangelogText: unchanged,
      fallbackNotes: '### Changes\n\n- Internal CI tweak',
    });

    expect(result.released).toBe(true);
    expect(result.version).toBe('1.0.9');
    expect(result.notes).toBe('### Changes\n\n- Internal CI tweak');
    expect(fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8')).toBe(unchanged);
  });

  it('resolves the next release version read-only without mutating any files on disk', () => {
    const changelog = `# Changelog\n\n## 2026-11-28 08:30\n\n- Pending feature\n`;
    const dir = createTempRepo('1.0.8', changelog);
    const beforeConfig = fs.readFileSync(path.join(dir, 'farm-waitlist', 'config.yaml'), 'utf8');
    const beforePkg = fs.readFileSync(path.join(dir, 'package.json'), 'utf8');

    const resolved = resolveNextReleaseVersion({
      rootDir: dir,
      autoBump: true,
      existingTags: ['v1.0.8'],
    });

    expect(resolved.version).toBe('1.0.9');
    expect(resolved.autoBumped).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'farm-waitlist', 'config.yaml'), 'utf8')).toBe(beforeConfig);
    expect(fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8')).toBe(changelog);
    expect(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).toBe(beforePkg);
  });
});
