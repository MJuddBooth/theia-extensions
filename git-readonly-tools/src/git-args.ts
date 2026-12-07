import * as path from 'path';

export const GIT_TOOL_NAMES = ['git_status', 'git_log', 'git_show', 'git_diff', 'git_branch'] as const;
export type GitToolName = typeof GIT_TOOL_NAMES[number];

export const MAX_OUTPUT_BYTES = 200 * 1024;

const DEFAULT_MAX_COUNT = 20;
const MAX_MAX_COUNT = 200;
const MAX_REVISION_LENGTH = 200;
const MAX_PATH_LENGTH = 500;

/** Branch, tag, commit or range. Deliberately excludes ':' so `rev:path` object syntax is not possible. */
const REVISION_PATTERN = /^[A-Za-z0-9._/~^@{}-]+$/;

/** Flags that stop git from running external or repo-configured programs. */
const SAFETY_FLAGS = ['--no-ext-diff', '--no-textconv'];

export interface StatusInput { path?: string }
export interface LogInput { revision?: string; path?: string; maxCount?: number }
export interface ShowInput { revision?: string; path?: string }
export interface DiffInput { revision?: string; staged?: boolean; path?: string }
export interface BranchInput { all?: boolean }

function revision(value: unknown, field: string): string {
    if (typeof value !== 'string' || value.length > MAX_REVISION_LENGTH || value.startsWith('-') || !REVISION_PATTERN.test(value)) {
        throw new Error(`Invalid ${field} "${String(value)}". Use a branch, tag, commit hash or range such as main..HEAD.`);
    }
    return value;
}

function optionalRevision(value: unknown, field: string): string[] {
    return value === undefined ? [] : [revision(value, field)];
}

function pathspec(value: unknown): string {
    if (typeof value !== 'string'
        || value.length === 0
        || value.length > MAX_PATH_LENGTH
        || value.includes('\0')
        || value.startsWith('-')
        || path.isAbsolute(value)
        || value.split(/[\\/]/).includes('..')) {
        throw new Error(`Invalid path "${String(value)}". Use a path relative to the repository without ".." segments.`);
    }
    return value;
}

/** Arguments after the revisions: `-- <path>` only when a path is given. */
function pathTail(value: unknown): string[] {
    return value === undefined ? [] : ['--', pathspec(value)];
}

function maxCount(value: unknown): number {
    if (value === undefined) {
        return DEFAULT_MAX_COUNT;
    }
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_MAX_COUNT) {
        throw new Error(`Invalid maxCount "${String(value)}". Use an integer from 1 to ${MAX_MAX_COUNT}.`);
    }
    return value;
}

/**
 * Builds the git argument vector for a read-only tool. Only the fields named below ever reach
 * argv, and every value is validated, so no free-form git options can be injected.
 * The returned array never includes the `git` executable itself.
 */
export function buildGitArgs(tool: GitToolName, input: Record<string, unknown>): string[] {
    const common = ['-c', 'core.fsmonitor=false', '--no-pager'];
    switch (tool) {
        case 'git_status':
            return [...common, 'status', '--porcelain=v1', '--branch', '--no-renames', ...pathTail(input.path as unknown)];
        case 'git_log':
            return [
                ...common, 'log', '--no-color', '--no-decorate', `--max-count=${maxCount(input.maxCount)}`,
                '--date=short', '--pretty=format:%h %ad %an %s',
                ...optionalRevision(input.revision, 'revision'),
                ...pathTail(input.path as unknown)
            ];
        case 'git_show': {
            const revisions = optionalRevision(input.revision, 'revision');
            return [
                ...common, 'show', '--no-color', ...SAFETY_FLAGS,
                ...(revisions.length > 0 ? revisions : ['HEAD']),
                ...pathTail(input.path as unknown)
            ];
        }
        case 'git_diff':
            return [
                ...common, 'diff', '--no-color', ...SAFETY_FLAGS,
                ...(input.staged === true ? ['--cached'] : []),
                ...optionalRevision(input.revision, 'revision'),
                ...pathTail(input.path as unknown)
            ];
        case 'git_branch':
            return [...common, 'branch', '--list', '--no-color', ...(input.all === true ? ['--all'] : [])];
    }
}
