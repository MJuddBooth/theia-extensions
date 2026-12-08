import * as path from 'path';

export const GIT_TOOL_NAMES = ['git_read', 'git_write', 'git_remote', 'git_destructive'] as const;
export type GitToolName = typeof GIT_TOOL_NAMES[number];

export const MAX_OUTPUT_BYTES = 200 * 1024;
const MAX_ARGS = 100;
const MAX_ARG_LENGTH = 2000;

/** Subcommands each tool can run. Which tool a call needs also depends on its arguments (see classify). */
export const TOOL_SUBCOMMANDS: Record<GitToolName, readonly string[]> = {
    git_read: ['blame', 'branch', 'clean', 'describe', 'diff', 'grep', 'log', 'ls-files', 'ls-tree', 'merge-base',
        'reflog', 'remote', 'rev-list', 'rev-parse', 'shortlog', 'show', 'show-ref', 'stash', 'status', 'tag'],
    git_write: ['add', 'branch', 'checkout', 'cherry-pick', 'commit', 'merge', 'mv', 'rebase', 'remote', 'reset',
        'restore', 'revert', 'rm', 'stash', 'switch', 'tag'],
    git_remote: ['fetch', 'pull', 'push', 'remote'],
    git_destructive: ['branch', 'checkout', 'cherry-pick', 'clean', 'commit', 'merge', 'mv', 'push', 'rebase', 'reflog',
        'remote', 'reset', 'restore', 'revert', 'rm', 'stash', 'switch', 'tag']
};

const ALL_SUBCOMMANDS = new Set(Object.values(TOOL_SUBCOMMANDS).flat());

const READ_ONLY = new Set(['blame', 'describe', 'diff', 'grep', 'log', 'ls-files', 'ls-tree', 'merge-base',
    'rev-list', 'rev-parse', 'shortlog', 'show', 'show-ref', 'status']);

/**
 * Options that run programs, read or write files outside the repository, or point git at another
 * repository. Abbreviations are rejected too, because git accepts unique prefixes of long options.
 */
const BLOCKED_LONG = ['--output', '--ext-diff', '--no-index', '--open-files-in-pager', '--upload-pack',
    '--receive-pack', '--exec', '--exec-path', '--contents', '--ignore-revs-file', '--pathspec-from-file'];

/** Short options that run programs, per subcommand. */
const BLOCKED_SHORT: Record<string, string> = { grep: 'O', rebase: 'x' };

/** Subcommands whose -m/--message value is free text and is not checked as a path. */
const MESSAGE_SUBCOMMANDS = new Set(['commit', 'tag', 'merge', 'stash']);

export interface OptionSpec {
    /** Short options that take a value, attached (-mfoo) or as the next argument (-m foo). */
    shortValue?: string;
    /** Short options that take an optional value, attached only. */
    shortOptional?: string;
    /** Long options that take the next argument as their value when no '=' is used. */
    longValue?: string[];
}

const LOG_SPEC: OptionSpec = { shortValue: 'nSGO' };

const OPTION_SPECS: Record<string, OptionSpec> = {
    blame: { shortValue: 'LS', longValue: ['--date'] },
    branch: {
        shortValue: 'u',
        longValue: ['--set-upstream-to', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--sort', '--format']
    },
    checkout: { shortValue: 'bB', longValue: ['--orphan', '--conflict'] },
    'cherry-pick': { shortValue: 'mX', shortOptional: 'S', longValue: ['--mainline', '--strategy', '--strategy-option'] },
    clean: { shortValue: 'e', longValue: ['--exclude'] },
    commit: {
        shortValue: 'mFCct', shortOptional: 'S',
        longValue: ['--message', '--file', '--reuse-message', '--reedit-message', '--template', '--author', '--date',
            '--fixup', '--squash', '--cleanup', '--trailer']
    },
    diff: LOG_SPEC,
    grep: {
        shortValue: 'efABCm', shortOptional: 'O',
        longValue: ['--max-depth', '--after-context', '--before-context', '--context', '--max-count', '--threads']
    },
    log: LOG_SPEC,
    'ls-files': { shortValue: 'xX', longValue: ['--exclude', '--exclude-from', '--exclude-per-directory', '--with-tree'] },
    merge: { shortValue: 'msX', shortOptional: 'S', longValue: ['--message', '--file', '--strategy', '--strategy-option', '--into-name'] },
    push: { shortValue: 'o', longValue: ['--push-option', '--repo'] },
    rebase: { shortValue: 'sXx', shortOptional: 'S', longValue: ['--onto', '--strategy', '--strategy-option', '--exec'] },
    restore: { shortValue: 's', longValue: ['--source'] },
    revert: { shortValue: 'mX', shortOptional: 'S', longValue: ['--mainline', '--strategy', '--strategy-option'] },
    shortlog: LOG_SPEC,
    show: LOG_SPEC,
    stash: { shortValue: 'm', longValue: ['--message'] },
    switch: { shortValue: 'cC', longValue: ['--create', '--force-create', '--orphan', '--conflict'] },
    tag: {
        shortValue: 'mFu',
        longValue: ['--message', '--file', '--local-user', '--sort', '--format', '--contains', '--no-contains', '--merged',
            '--no-merged', '--points-at', '--cleanup']
    }
};

export interface ParsedArgs {
    shorts: Set<string>;
    longs: string[];
    positionals: string[];
    /** Arguments after `--`, or undefined when there is no `--`. */
    paths: string[] | undefined;
    values: { option: string; value: string }[];
}

export function parseArgs(args: string[], spec: OptionSpec = {}): ParsedArgs {
    const result: ParsedArgs = { shorts: new Set(), longs: [], positionals: [], paths: undefined, values: [] };
    const shortValue = spec.shortValue ?? '';
    const shortOptional = spec.shortOptional ?? '';
    const longValue = spec.longValue ?? [];
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--') {
            result.paths = args.slice(i + 1);
            break;
        }
        if (arg.startsWith('--')) {
            const eq = arg.indexOf('=');
            const name = eq === -1 ? arg : arg.slice(0, eq);
            result.longs.push(name);
            if (eq !== -1) {
                result.values.push({ option: name, value: arg.slice(eq + 1) });
            } else if (longValue.includes(name) && i + 1 < args.length) {
                result.values.push({ option: name, value: args[++i] });
            }
        } else if (arg.startsWith('-') && arg.length > 1) {
            for (let j = 1; j < arg.length; j++) {
                const letter = arg[j];
                result.shorts.add(letter);
                if (shortValue.includes(letter) || shortOptional.includes(letter)) {
                    const rest = arg.slice(j + 1);
                    if (rest !== '') {
                        result.values.push({ option: `-${letter}`, value: rest });
                    } else if (shortValue.includes(letter) && i + 1 < args.length) {
                        result.values.push({ option: `-${letter}`, value: args[++i] });
                    }
                    break;
                }
            }
        } else {
            result.positionals.push(arg);
        }
    }
    return result;
}

/** True for the option or an abbreviation of it (git accepts unique prefixes). */
function matchesLong(name: string, flag: string): boolean {
    return name === flag || (name.length >= 3 && flag.startsWith(name));
}

/** For flags that make a call riskier: abbreviations count. */
function hasLong(p: ParsedArgs, ...flags: string[]): boolean {
    return p.longs.some(name => flags.some(flag => matchesLong(name, flag)));
}

/** For flags that make a call less risky: exact names only, so abbreviations fall back to the riskier tool. */
function hasExact(p: ParsedArgs, ...flags: string[]): boolean {
    return p.longs.some(name => flags.includes(name));
}

function hasShort(p: ParsedArgs, letters: string): boolean {
    return [...letters].some(letter => p.shorts.has(letter));
}

function isListing(p: ParsedArgs, shortLetters: string, longFlags: string[]): boolean {
    return hasShort(p, shortLetters) || hasExact(p, ...longFlags)
        || (p.positionals.length === 0 && (p.paths === undefined || p.paths.length === 0));
}

/** Returns the tool a git call needs, from its subcommand and parsed arguments. */
export function classify(subcommand: string, p: ParsedArgs): GitToolName {
    const first = p.positionals[0];
    switch (subcommand) {
        case 'add':
            return 'git_write';
        case 'fetch':
        case 'pull':
            return 'git_remote';
        case 'branch':
            if (hasShort(p, 'DMCf') || hasLong(p, '--force')) {
                return 'git_destructive';
            }
            if (hasShort(p, 'dmcut') || hasLong(p, '--delete', '--move', '--copy', '--set-upstream-to', '--unset-upstream',
                '--edit-description', '--track', '--no-track', '--create-reflog', '--recurse-submodules')) {
                return 'git_write';
            }
            return isListing(p, 'lv', ['--list', '--show-current', '--contains', '--no-contains', '--merged', '--no-merged',
                '--points-at', '--verbose']) ? 'git_read' : 'git_write';
        case 'tag':
            if (hasShort(p, 'df') || hasLong(p, '--delete', '--force')) {
                return 'git_destructive';
            }
            return isListing(p, 'lnv', ['--list', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at',
                '--verify']) ? 'git_read' : 'git_write';
        case 'stash':
            if (first === 'list' || first === 'show') {
                return 'git_read';
            }
            return first === 'drop' || first === 'clear' ? 'git_destructive' : 'git_write';
        case 'reflog':
            return first === 'expire' || first === 'delete' ? 'git_destructive' : 'git_read';
        case 'remote':
            if (first === undefined || first === 'get-url') {
                return 'git_read';
            }
            if (first === 'show') {
                return hasShort(p, 'n') ? 'git_read' : 'git_remote';
            }
            if (first === 'update' || first === 'prune') {
                return 'git_remote';
            }
            if (['add', 'rename', 'set-url', 'set-head', 'set-branches'].includes(first)) {
                return 'git_write';
            }
            return 'git_destructive';
        case 'clean':
            return hasShort(p, 'n') || hasExact(p, '--dry-run') ? 'git_read' : 'git_destructive';
        case 'commit':
            return hasLong(p, '--amend') ? 'git_destructive' : 'git_write';
        case 'merge':
        case 'rebase':
        case 'cherry-pick':
        case 'revert':
            return hasLong(p, '--abort', '--skip', '--quit') ? 'git_destructive' : 'git_write';
        case 'checkout':
            if (hasShort(p, 'fBpm23') || hasLong(p, '--force', '--ours', '--theirs', '--patch', '--merge', '--overlay',
                '--no-overlay', '--conflict')) {
                return 'git_destructive';
            }
            return p.paths !== undefined && p.paths.length > 0 ? 'git_destructive' : 'git_write';
        case 'switch':
            return hasShort(p, 'fCm') || hasLong(p, '--force', '--force-create', '--discard-changes', '--merge')
                ? 'git_destructive' : 'git_write';
        case 'restore':
            return (hasShort(p, 'S') || hasExact(p, '--staged')) && !hasShort(p, 'Wp') && !hasLong(p, '--worktree', '--patch')
                ? 'git_write' : 'git_destructive';
        case 'reset':
            if (hasShort(p, 'p') || hasLong(p, '--hard', '--soft', '--merge', '--keep', '--patch')) {
                return 'git_destructive';
            }
            return first === undefined || first === 'HEAD' ? 'git_write' : 'git_destructive';
        case 'rm':
        case 'mv':
            return hasShort(p, 'f') || hasLong(p, '--force') ? 'git_destructive' : 'git_write';
        case 'push':
            if (hasShort(p, 'fd') || hasLong(p, '--force', '--force-with-lease', '--force-if-includes', '--delete', '--mirror', '--prune')
                || p.positionals.some(ref => ref.startsWith('+') || ref.startsWith(':'))) {
                return 'git_destructive';
            }
            return 'git_remote';
        default:
            if (READ_ONLY.has(subcommand)) {
                return 'git_read';
            }
            throw new Error(`Unsupported git subcommand "${subcommand}".`);
    }
}

function escapesRepo(value: string): boolean {
    return path.isAbsolute(value) || value.startsWith('~') || value.split(/[\\/]/).includes('..');
}

function validateArgs(args: unknown): string[] {
    if (args === undefined) {
        return [];
    }
    if (!Array.isArray(args) || args.length > MAX_ARGS) {
        throw new Error(`args must be an array of at most ${MAX_ARGS} strings.`);
    }
    for (const arg of args) {
        if (typeof arg !== 'string' || arg.length > MAX_ARG_LENGTH || arg.includes('\0')) {
            throw new Error(`Invalid argument ${JSON.stringify(arg)}: args must be strings of at most ${MAX_ARG_LENGTH} characters.`);
        }
    }
    return args as string[];
}

function checkSafety(subcommand: string, p: ParsedArgs): void {
    for (const name of p.longs) {
        const blocked = BLOCKED_LONG.find(flag => matchesLong(name, flag));
        if (blocked !== undefined) {
            throw new Error(`Option "${name}" is not allowed (${blocked} can run programs or reach outside the repository).`);
        }
    }
    const blockedShort = BLOCKED_SHORT[subcommand];
    if (blockedShort !== undefined && hasShort(p, blockedShort)) {
        throw new Error(`Option "-${blockedShort}" is not allowed for git ${subcommand} because it runs a program.`);
    }
    const isMessage = (option: string) => MESSAGE_SUBCOMMANDS.has(subcommand) && (option === '-m' || matchesLong(option, '--message'));
    const checked = [
        ...p.positionals,
        ...(p.paths ?? []),
        ...p.values.filter(v => !isMessage(v.option)).map(v => v.value)
    ];
    for (const value of checked) {
        if (escapesRepo(value)) {
            throw new Error(`Argument "${value}" is an absolute, "~" or ".." path. Use paths relative to the repository.`);
        }
    }
}

/**
 * Validates a tool call and returns the git argv (without the "git" executable). Throws when the
 * subcommand is unsupported, an argument is unsafe, or the call belongs to a different tool.
 */
export function buildGitCommand(tool: GitToolName, subcommand: unknown, args: unknown): string[] {
    if (typeof subcommand !== 'string' || !ALL_SUBCOMMANDS.has(subcommand)) {
        throw new Error(`Unsupported git subcommand ${JSON.stringify(subcommand)}. ${tool} runs: ${TOOL_SUBCOMMANDS[tool].join(', ')}.`);
    }
    const list = validateArgs(args);
    const parsed = parseArgs(list, OPTION_SPECS[subcommand]);
    checkSafety(subcommand, parsed);
    const needed = classify(subcommand, parsed);
    if (needed !== tool) {
        throw new Error(`"git ${[subcommand, ...list].join(' ')}" must be run with ${needed}, not ${tool}.`);
    }
    const extra = ['diff', 'log', 'show'].includes(subcommand) ? ['--no-ext-diff'] : [];
    // `checkout <name>` restores a file when <name> is not a ref. A trailing `--` makes git treat
    // every argument as a ref, so git_write can only switch or create branches.
    const tail = subcommand === 'checkout' && parsed.paths === undefined ? ['--'] : [];
    return ['-c', 'core.fsmonitor=false', '--no-pager', subcommand, ...extra, ...list, ...tail];
}
