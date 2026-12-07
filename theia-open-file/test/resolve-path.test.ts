import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { homedir, tmpdir } from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { resolveFilePath, toRange, WorkspaceRoot } from '../src/resolve-path';

function fixture(): { roots: WorkspaceRoot[]; file: string; outside: string } {
    const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'open-file-')));
    const rootA = path.join(base, 'rootA');
    const rootB = path.join(base, 'rootB');
    mkdirSync(path.join(rootA, 'src'), { recursive: true });
    mkdirSync(rootB);
    const file = path.join(rootA, 'src', 'a.py');
    writeFileSync(file, 'print(1)\n');
    const outside = path.join(base, 'outside.txt');
    writeFileSync(outside, 'secret\n');
    symlinkSync(outside, path.join(rootB, 'link.txt'));
    return { roots: [{ name: 'proj', path: rootA }, { name: 'other', path: rootB }], file, outside };
}

test('workspace-relative, root-relative, absolute and file:// paths resolve to the same file', () => {
    const { roots, file } = fixture();
    for (const input of ['proj/src/a.py', 'src/a.py', file, pathToFileURL(file).href]) {
        assert.equal(resolveFilePath(input, roots), file, input);
    }
});

test('rejects empty and non-string paths', () => {
    const { roots } = fixture();
    assert.throws(() => resolveFilePath('', roots));
    assert.throws(() => resolveFilePath(42, roots));
    assert.throws(() => resolveFilePath(undefined, roots));
});

test('rejects a nonexistent path', () => {
    const { roots } = fixture();
    assert.throws(() => resolveFilePath('proj/src/missing.py', roots), /not found/);
});

test('rejects a directory', () => {
    const { roots } = fixture();
    assert.throws(() => resolveFilePath('proj/src', roots), /directory/);
});

test('resolves parent-relative paths that leave a root', () => {
    const { roots, outside } = fixture();
    assert.equal(resolveFilePath('../outside.txt', roots), outside);
});

test('resolves absolute paths outside the roots', () => {
    const { roots, outside } = fixture();
    assert.equal(resolveFilePath(outside, roots), outside);
});

test('resolves symlinks inside a root that point outside', () => {
    const { roots, outside } = fixture();
    assert.equal(resolveFilePath('other/link.txt', roots), outside);
});

test('works with no workspace folders', () => {
    const { outside } = fixture();
    assert.equal(resolveFilePath(outside, []), outside);
    assert.equal(resolveFilePath(pathToFileURL(outside).href, []), outside);
    assert.throws(() => resolveFilePath('src/a.py', []), /absolute path/);
});

test('not-found messages depend on the kind of path', () => {
    const { roots, outside } = fixture();
    assert.throws(() => resolveFilePath(outside + '.missing', roots), /^Error: File ".*" was not found\.$/);
    assert.throws(() => resolveFilePath('~/no-such-file-open-file-test', roots), /was not found\.$/);
    assert.throws(() => resolveFilePath('src/missing.py', roots), /relative to the open workspace folders/);
});

test('expands ~ to the home directory', () => {
    const dir = mkdtempSync(path.join(homedir(), '.open-file-test-'));
    try {
        const file = path.join(dir, 'h.txt');
        writeFileSync(file, 'x\n');
        assert.equal(resolveFilePath(`~/${path.relative(homedir(), file)}`, []), realpathSync(file));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('toRange returns undefined without line', () => {
    assert.equal(toRange({}), undefined);
    assert.throws(() => toRange({ endLine: 3 }));
});

test('toRange converts 1-based to 0-based', () => {
    assert.deepEqual(toRange({ line: 42 }), { startLine: 41, startChar: 0, endLine: 41, endChar: 0 });
    assert.deepEqual(toRange({ line: 2, column: 5, endLine: 4, endColumn: 3 }),
        { startLine: 1, startChar: 4, endLine: 3, endChar: 2 });
    assert.deepEqual(toRange({ line: 2, endLine: 4 }),
        { startLine: 1, startChar: 0, endLine: 3, endChar: Number.MAX_SAFE_INTEGER });
});

test('toRange rejects non-positive, fractional and string numbers', () => {
    assert.throws(() => toRange({ line: 0 }));
    assert.throws(() => toRange({ line: 2.5 }));
    assert.throws(() => toRange({ line: '3' }));
    assert.throws(() => toRange({ line: 1, column: 0 }));
    assert.throws(() => toRange({ line: 1, endColumn: -1 }));
});

test('toRange clamps lines to lineCount', () => {
    assert.deepEqual(toRange({ line: 100, endLine: 200 }, 10),
        { startLine: 9, startChar: 0, endLine: 9, endChar: Number.MAX_SAFE_INTEGER });
});

test('toRange swaps an end that comes before the start', () => {
    assert.deepEqual(toRange({ line: 10, column: 2, endLine: 5, endColumn: 7 }),
        { startLine: 4, startChar: 6, endLine: 9, endChar: 1 });
    assert.deepEqual(toRange({ line: 3, column: 8, endColumn: 2 }),
        { startLine: 2, startChar: 1, endLine: 2, endChar: 7 });
});
