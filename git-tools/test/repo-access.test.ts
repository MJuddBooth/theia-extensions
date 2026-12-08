import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { allowedExternalRoots, ensureAllowed, isInside, locateRepo, WorkspaceRoot } from '../src/repo-access';

function fixture() {
    const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'git-tools-access-')));
    const home = path.join(base, 'home');
    const ws = path.join(base, 'ws');
    const ext = path.join(home, 'git', 'ext');
    const other = path.join(base, 'other');
    for (const dir of [path.join(ws, 'sub'), path.join(ext, 'pkg'), other]) {
        mkdirSync(dir, { recursive: true });
    }
    writeFileSync(path.join(home, 'file.txt'), 'x\n');
    symlinkSync(other, path.join(ext, 'escape'));
    const workspace: WorkspaceRoot[] = [{ name: 'proj', path: ws }];
    return { base, home, ws, ext, other, workspace };
}

test('allowedExternalRoots accepts absolute, ~ and file:// entries, with or without trailing slash', () => {
    const { home, ext } = fixture();
    const entries = [ext, `${ext}/`, '~/git/ext', '~/git/ext/', pathToFileURL(ext).href];
    assert.deepEqual(allowedExternalRoots(entries, home), entries.map(() => ext));
});

test('allowedExternalRoots skips non-strings, blanks, relative, other schemes and missing paths', () => {
    const { home, ext } = fixture();
    const entries = [42, null, '', '   ', 'relative/dir', 'https://example.com/x', '~/missing', ext];
    assert.deepEqual(allowedExternalRoots(entries, home), [ext]);
    assert.deepEqual(allowedExternalRoots(undefined, home), []);
    assert.deepEqual(allowedExternalRoots('~/git/ext', home), []);
});

test('allowedExternalRoots resolves symlinked entries to their target', () => {
    const { home, ext, base } = fixture();
    const link = path.join(base, 'link-to-ext');
    symlinkSync(ext, link);
    assert.deepEqual(allowedExternalRoots([link], home), [ext]);
});

test('isInside: equal, nested, sibling with shared prefix, parent', () => {
    assert.equal(isInside('/a/b', '/a/b', false), true);
    assert.equal(isInside('/a/b/c', '/a/b', false), true);
    assert.equal(isInside('/a/bc', '/a/b', false), false);
    assert.equal(isInside('/a', '/a/b', false), false);
});

test('isInside: case handling follows the flag', () => {
    assert.equal(isInside('/Users/X/Git/Ext/pkg', '/users/x/git/ext', true), true);
    assert.equal(isInside('/Users/X/Git/Ext/pkg', '/users/x/git/ext', false), false);
});

test('locateRepo: default, root name, root-relative, absolute and ~', () => {
    const { home, ws, ext, workspace } = fixture();
    assert.equal(locateRepo(undefined, workspace, home), ws);
    assert.equal(locateRepo('', workspace, home), ws);
    assert.equal(locateRepo('proj', workspace, home), ws);
    assert.equal(locateRepo('proj/sub', workspace, home), path.join(ws, 'sub'));
    assert.equal(locateRepo('sub', workspace, home), path.join(ws, 'sub'));
    assert.equal(locateRepo(ext, workspace, home), ext);
    assert.equal(locateRepo('~/git/ext/pkg', workspace, home), path.join(ext, 'pkg'));
    assert.equal(locateRepo('~/git/ext', [], home), ext);
});

test('locateRepo: errors for missing paths and for no workspace without repo', () => {
    const { home, workspace } = fixture();
    assert.throws(() => locateRepo('nope', workspace, home), /not found/);
    assert.throws(() => locateRepo(undefined, [], home), /absolute or "~\/" path/);
});

test('locateRepo resolves symlinks so ensureAllowed sees the real location', () => {
    const { home, ext, other, workspace } = fixture();
    const dir = locateRepo('~/git/ext/escape', workspace, home);
    assert.equal(dir, other);
    assert.throws(() => ensureAllowed(dir, [ext], 'Repository', false), /outside/);
});

test('ensureAllowed accepts workspace and allow-listed directories only', () => {
    const { ws, ext, other, base } = fixture();
    const allowed = [ws, ext];
    ensureAllowed(ws, allowed, 'Repository', false);
    ensureAllowed(path.join(ext, 'pkg'), allowed, 'Repository', false);
    assert.throws(() => ensureAllowed(other, allowed, 'Repository', false), /allowedExternalPaths/);
    // A repository nested in an allowed directory whose top level is above it is rejected.
    assert.throws(() => ensureAllowed(base, [path.join(ext, 'pkg')], 'Repository top level', false), /top level/);
    assert.throws(() => ensureAllowed(ws, [], 'Repository', false), /outside/);
});
