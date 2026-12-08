import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { buildGitCommand, classify, GIT_TOOL_NAMES, GitToolName, parseArgs, TOOL_SUBCOMMANDS } from '../src/git-command';

function tierOf(subcommand: string, args: string[] = []): GitToolName | 'rejected' {
    for (const tool of GIT_TOOL_NAMES) {
        try {
            buildGitCommand(tool, subcommand, args);
            return tool;
        } catch {
            // try the next tool
        }
    }
    return 'rejected';
}

function expectTiers(cases: [string, string[], GitToolName | 'rejected'][]): void {
    for (const [subcommand, args, expected] of cases) {
        assert.equal(tierOf(subcommand, args), expected, `git ${subcommand} ${args.join(' ')}`);
    }
}

test('exactly one tool accepts each call', () => {
    const calls: [string, string[]][] = [['status', []], ['commit', ['-m', 'x']], ['push', []], ['reset', ['--hard']]];
    for (const [subcommand, args] of calls) {
        const accepting = GIT_TOOL_NAMES.filter(tool => {
            try { buildGitCommand(tool, subcommand, args); return true; } catch { return false; }
        });
        assert.equal(accepting.length, 1, subcommand);
    }
});

test('wrong tool error names the right tool', () => {
    assert.throws(() => buildGitCommand('git_read', 'commit', ['-m', 'x']), /must be run with git_write/);
    assert.throws(() => buildGitCommand('git_write', 'reset', ['--hard']), /must be run with git_destructive/);
    assert.throws(() => buildGitCommand('git_remote', 'push', ['--force']), /must be run with git_destructive/);
});

test('read-only commands', () => {
    expectTiers([
        ['status', [], 'git_read'], ['log', ['--oneline', '-n', '5'], 'git_read'], ['diff', ['--cached'], 'git_read'],
        ['show', ['HEAD:src/a.ts'], 'git_read'], ['blame', ['-L', '1,5', 'a.ts'], 'git_read'],
        ['grep', ['-n', 'TODO'], 'git_read'], ['ls-files', [], 'git_read'], ['rev-parse', ['HEAD'], 'git_read'],
        ['branch', [], 'git_read'], ['branch', ['-a', '-v'], 'git_read'], ['branch', ['--contains', 'abc'], 'git_read'],
        ['branch', ['--list', 'feat*'], 'git_read'], ['branch', ['--show-current'], 'git_read'],
        ['tag', [], 'git_read'], ['tag', ['-l', 'v*'], 'git_read'], ['tag', ['-n'], 'git_read'],
        ['stash', ['list'], 'git_read'], ['stash', ['show', '-p'], 'git_read'],
        ['remote', [], 'git_read'], ['remote', ['-v'], 'git_read'], ['remote', ['get-url', 'origin'], 'git_read'],
        ['remote', ['show', '-n', 'origin'], 'git_read'], ['reflog', [], 'git_read'], ['clean', ['-nd'], 'git_read']
    ]);
});

test('write commands', () => {
    expectTiers([
        ['add', ['a.txt'], 'git_write'], ['commit', ['-m', 'fix'], 'git_write'], ['commit', ['-am', 'fix'], 'git_write'],
        ['switch', ['main'], 'git_write'], ['switch', ['-c', 'feature'], 'git_write'],
        ['checkout', ['main'], 'git_write'], ['checkout', ['-b', 'feature'], 'git_write'], ['checkout', ['-bfeature'], 'git_write'],
        ['branch', ['new'], 'git_write'], ['branch', ['-d', 'old'], 'git_write'], ['branch', ['-u', 'origin/main'], 'git_write'],
        ['tag', ['v1'], 'git_write'], ['tag', ['-a', 'v1', '-m', 'release'], 'git_write'],
        ['tag', ['-mnotes', 'v1'], 'git_write'],
        ['stash', [], 'git_write'], ['stash', ['pop'], 'git_write'], ['stash', ['-m', 'wip'], 'git_write'],
        ['restore', ['--staged', 'a.txt'], 'git_write'], ['restore', ['-S', 'a.txt'], 'git_write'],
        ['reset', [], 'git_write'], ['reset', ['HEAD'], 'git_write'], ['reset', ['--', 'a.txt'], 'git_write'],
        ['reset', ['HEAD', 'a.txt'], 'git_write'], ['rm', ['a.txt'], 'git_write'], ['mv', ['a', 'b'], 'git_write'],
        ['merge', ['feature'], 'git_write'], ['rebase', ['main'], 'git_write'], ['rebase', ['--continue'], 'git_write'],
        ['cherry-pick', ['abc'], 'git_write'], ['revert', ['abc'], 'git_write'],
        ['remote', ['add', 'upstream', 'git@github.com:x/y.git'], 'git_write']
    ]);
});

test('remote commands', () => {
    expectTiers([
        ['fetch', [], 'git_remote'], ['pull', ['--rebase'], 'git_remote'], ['push', [], 'git_remote'],
        ['push', ['-u', 'origin', 'main'], 'git_remote'], ['remote', ['show', 'origin'], 'git_remote'],
        ['remote', ['update'], 'git_remote']
    ]);
});

test('destructive commands, including abbreviations and short clusters', () => {
    expectTiers([
        ['reset', ['--hard'], 'git_destructive'], ['reset', ['--ha'], 'git_destructive'], ['reset', ['HEAD~1'], 'git_destructive'],
        ['reset', ['--soft', 'HEAD~1'], 'git_destructive'], ['reset', ['a.txt'], 'git_destructive'],
        ['restore', ['a.txt'], 'git_destructive'], ['restore', ['--staged', '--worktree', 'a.txt'], 'git_destructive'],
        ['checkout', ['--', 'a.txt'], 'git_destructive'], ['checkout', ['-f', 'main'], 'git_destructive'],
        ['checkout', ['-B', 'main'], 'git_destructive'], ['checkout', ['--theirs', '--', 'a'], 'git_destructive'],
        ['switch', ['-C', 'main'], 'git_destructive'], ['switch', ['--discard-changes', 'main'], 'git_destructive'],
        ['clean', ['-fd'], 'git_destructive'], ['clean', ['--dry'], 'git_destructive'],
        ['branch', ['-D', 'x'], 'git_destructive'], ['branch', ['-df', 'x'], 'git_destructive'], ['branch', ['-M', 'x'], 'git_destructive'],
        ['tag', ['-d', 'v1'], 'git_destructive'], ['tag', ['-f', 'v1'], 'git_destructive'],
        ['stash', ['drop'], 'git_destructive'], ['stash', ['clear'], 'git_destructive'],
        ['commit', ['--amend', '--no-edit'], 'git_destructive'], ['commit', ['--am'], 'git_destructive'],
        ['rebase', ['--abort'], 'git_destructive'], ['merge', ['--abort'], 'git_destructive'], ['cherry-pick', ['--skip'], 'git_destructive'],
        ['push', ['--force'], 'git_destructive'], ['push', ['-f'], 'git_destructive'], ['push', ['-uf', 'origin', 'main'], 'git_destructive'],
        ['push', ['--force-with-lease'], 'git_destructive'], ['push', ['--forc'], 'git_destructive'],
        ['push', ['origin', '+main'], 'git_destructive'], ['push', ['origin', ':old'], 'git_destructive'],
        ['push', ['--delete', 'origin', 'x'], 'git_destructive'], ['push', ['--mirror'], 'git_destructive'],
        ['rm', ['-rf', 'dir'], 'git_destructive'], ['mv', ['-f', 'a', 'b'], 'git_destructive'],
        ['remote', ['remove', 'origin'], 'git_destructive'], ['reflog', ['expire', '--all'], 'git_destructive']
    ]);
});

test('rejects unsupported subcommands', () => {
    expectTiers([['config', ['core.pager', 'sh'], 'rejected'], ['submodule', [], 'rejected'], ['bisect', ['run', 'x'], 'rejected'],
        ['--exec-path=/tmp', [], 'rejected'], ['!sh', [], 'rejected']]);
    assert.throws(() => buildGitCommand('git_read', 42, []), /Unsupported/);
});

test('rejects options that run programs or reach outside the repository', () => {
    expectTiers([
        ['diff', ['--output=/tmp/x'], 'rejected'], ['diff', ['--outp=x'], 'rejected'], ['diff', ['--ext-diff'], 'rejected'],
        ['diff', ['--no-index', 'a', 'b'], 'rejected'], ['grep', ['-O', 'x'], 'rejected'], ['grep', ['-Ovim', 'x'], 'rejected'],
        ['grep', ['--open-files-in-pager'], 'rejected'], ['fetch', ['--upload-pack=touch /tmp/x'], 'rejected'],
        ['push', ['--receive-pack=x'], 'rejected'], ['push', ['--exec=x'], 'rejected'],
        ['rebase', ['-x', 'make', 'main'], 'rejected'], ['rebase', ['-ix', 'make'], 'rejected'], ['rebase', ['--exec', 'make'], 'rejected'],
        ['rebase', ['--exe=make'], 'rejected'], ['blame', ['--contents', 'x', 'a'], 'rejected'],
        ['add', ['--pathspec-from-file=x'], 'rejected']
    ]);
});

test('rejects absolute, ~ and .. paths in arguments and option values', () => {
    expectTiers([
        ['log', ['--', '/etc/passwd'], 'rejected'], ['show', ['../x'], 'rejected'], ['add', ['~/x'], 'rejected'],
        ['commit', ['-F', '/etc/passwd'], 'rejected'], ['commit', ['--file=../x'], 'rejected'],
        ['grep', ['-f/etc/passwd'], 'rejected'], ['ls-files', ['--exclude-from=/etc/x'], 'rejected'],
        ['fetch', ['/other/repo'], 'rejected']
    ]);
    expectTiers([['commit', ['-m', '/usr path fix'], 'git_write'], ['commit', ['--message=../x'], 'git_write'],
        ['log', ['main..HEAD'], 'git_read'], ['log', ['HEAD~3'], 'git_read']]);
});

test('rejects malformed args', () => {
    assert.throws(() => buildGitCommand('git_read', 'log', 'oneline'), /array/);
    assert.throws(() => buildGitCommand('git_read', 'log', [1]), /strings/);
    assert.throws(() => buildGitCommand('git_read', 'log', ['a\0b']), /strings/);
    assert.throws(() => buildGitCommand('git_read', 'log', new Array(101).fill('-q')), /array/);
});

test('argv shape: no git executable, safe prefix, ext-diff off, checkout ends with --', () => {
    const argv = buildGitCommand('git_read', 'diff', ['--stat']);
    assert.deepEqual(argv.slice(0, 5), ['-c', 'core.fsmonitor=false', '--no-pager', 'diff', '--no-ext-diff']);
    assert.deepEqual(buildGitCommand('git_write', 'checkout', ['main']).slice(-2), ['main', '--']);
    assert.deepEqual(buildGitCommand('git_destructive', 'checkout', ['--', 'a']).slice(-2), ['--', 'a']);
});

test('parseArgs handles clusters, attached values and --', () => {
    const p = parseArgs(['-mfix', '-vd', '--x=1', 'pos', '--', 'p'], { shortValue: 'm' });
    assert.deepEqual([...p.shorts].sort(), ['d', 'm', 'v']);
    assert.deepEqual(p.positionals, ['pos']);
    assert.deepEqual(p.paths, ['p']);
    assert.deepEqual(p.values, [{ option: '-m', value: 'fix' }, { option: '--x', value: '1' }]);
    assert.equal(classify('tag', parseArgs(['-mnotes', 'v1'], { shortValue: 'mFu' })), 'git_write');
});

test('package.json enums match TOOL_SUBCOMMANDS', () => {
    const pkg = JSON.parse(readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8'));
    const tools = pkg.contributes.languageModelTools as { name: GitToolName; inputSchema: { properties: { subcommand: { enum: string[] } } } }[];
    assert.deepEqual(tools.map(t => t.name), [...GIT_TOOL_NAMES]);
    for (const t of tools) {
        assert.deepEqual(t.inputSchema.properties.subcommand.enum, [...TOOL_SUBCOMMANDS[t.name]], t.name);
    }
});

test('every TOOL_SUBCOMMANDS entry is reachable from that tool', () => {
    const samples: Record<string, string[][]> = {
        branch: [[], ['x'], ['-D', 'x']], tag: [[], ['v'], ['-d', 'v']], stash: [['list'], [], ['drop']],
        remote: [[], ['add', 'a', 'b'], ['show', 'o'], ['remove', 'o']], reflog: [[], ['expire']], clean: [['-n'], ['-f']],
        commit: [['-m', 'x'], ['--amend']], checkout: [['main'], ['--', 'a']], switch: [['main'], ['-C', 'x']],
        restore: [['--staged', 'a'], ['a']], reset: [[], ['--hard']], rm: [['a'], ['-f', 'a']], mv: [['a', 'b'], ['-f', 'a', 'b']],
        push: [[], ['-f']], merge: [['x'], ['--abort']], rebase: [['x'], ['--abort']], 'cherry-pick': [['x'], ['--abort']],
        revert: [['x'], ['--abort']]
    };
    for (const tool of GIT_TOOL_NAMES) {
        for (const subcommand of TOOL_SUBCOMMANDS[tool]) {
            const ok = (samples[subcommand] ?? [[]]).some(args => {
                try { buildGitCommand(tool, subcommand, args); return true; } catch { return false; }
            });
            assert.ok(ok, `${tool} ${subcommand}`);
        }
    }
});

test('commands run against a real repository', () => {
    const repo = mkdtempSync(path.join(tmpdir(), 'git-tools-'));
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: ':', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t',
        GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
    const git = (tool: GitToolName, subcommand: string, args: string[] = []) =>
        execFileSync('git', buildGitCommand(tool, subcommand, args), { cwd: repo, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    git('git_write', 'add', ['a.txt']);
    git('git_write', 'commit', ['-q', '-m', 'first']);
    assert.match(git('git_read', 'log', ['--oneline']), /first/);
    git('git_write', 'switch', ['-q', '-c', 'feature']);
    git('git_write', 'checkout', ['-q', 'main']);
    assert.equal(git('git_read', 'branch', ['--show-current']).trim(), 'main');

    writeFileSync(path.join(repo, 'a.txt'), 'changed\n');
    // `checkout a.txt` would discard the change; through git_write it must fail instead.
    assert.throws(() => git('git_write', 'checkout', ['a.txt']));
    assert.equal(readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'changed\n');
    assert.match(git('git_read', 'diff', []), /\+changed/);
    git('git_write', 'add', ['a.txt']);
    git('git_write', 'reset', ['-q', '--', 'a.txt']);
    assert.equal(git('git_read', 'diff', ['--cached']), '');
    git('git_destructive', 'checkout', ['--', 'a.txt']);
    assert.equal(readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'one\n');

    writeFileSync(path.join(repo, 'junk.txt'), 'x\n');
    assert.match(git('git_read', 'clean', ['-n']), /junk\.txt/);
    git('git_destructive', 'clean', ['-fq']);
    assert.equal(existsSync(path.join(repo, 'junk.txt')), false);
    git('git_destructive', 'branch', ['-D', 'feature']);
    assert.equal(git('git_read', 'branch', ['--list', 'feature']), '');
});
