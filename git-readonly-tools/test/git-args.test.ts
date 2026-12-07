import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { buildGitArgs } from '../src/git-args';

test('rejects injected git options in revisions', () => {
    assert.throws(() => buildGitArgs('git_log', { revision: '--output=/tmp/x' }));
    assert.throws(() => buildGitArgs('git_show', { revision: 'HEAD:secret' }));
});

test('rejects absolute and parent paths', () => {
    assert.throws(() => buildGitArgs('git_status', { path: '/etc/passwd' }));
    assert.throws(() => buildGitArgs('git_diff', { path: '../outside' }));
    assert.throws(() => buildGitArgs('git_log', { path: '-x' }));
});

test('rejects out-of-range maxCount', () => {
    assert.throws(() => buildGitArgs('git_log', { maxCount: 0 }));
    assert.throws(() => buildGitArgs('git_log', { maxCount: 1000 }));
    assert.throws(() => buildGitArgs('git_log', { maxCount: 2.5 }));
});

test('git_show defaults to HEAD', () => {
    const args = buildGitArgs('git_show', {});
    assert.ok(args.includes('HEAD'));
});

test('argv never includes a git executable or unsafe pager/ext-diff settings', () => {
    for (const tool of ['git_status', 'git_log', 'git_show', 'git_diff', 'git_branch'] as const) {
        const args = buildGitArgs(tool, {});
        assert.notEqual(args[0], 'git');
        assert.ok(args.includes('--no-pager'));
    }
});

test('argv is accepted by real git', () => {
    const repo = mkdtempSync(path.join(tmpdir(), 'git-ro-'));
    const run = (args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    run(['init', '-q']);
    run(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init']);
    writeFileSync(path.join(repo, 'a.txt'), 'hello\n');
    run(['add', 'a.txt']);
    for (const tool of ['git_status', 'git_log', 'git_show', 'git_diff', 'git_branch'] as const) {
        run(buildGitArgs(tool, { path: 'a.txt' }));
    }
    run(buildGitArgs('git_diff', { staged: true }));
    run(buildGitArgs('git_log', { maxCount: 5 }));
});
