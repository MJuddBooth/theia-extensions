import { existsSync, realpathSync } from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

export interface WorkspaceRoot {
    name: string;
    /** Realpath of the workspace folder. */
    path: string;
}

/** Path comparisons ignore case where the default file systems do (macOS, Windows), like Theia. */
export const CASE_INSENSITIVE = process.platform === 'darwin' || process.platform === 'win32';

function expandHome(value: string, home: string): string {
    if (value === '~') {
        return home;
    }
    return value.startsWith('~/') || value.startsWith('~\\') ? path.join(home, value.slice(2)) : value;
}

/**
 * Converts `ai-features.workspaceFunctions.allowedExternalPaths` entries to realpaths. Like Theia,
 * it accepts absolute paths, `~` paths and file:// URIs, and skips non-strings, blanks and other
 * URI schemes. Relative and nonexistent entries are skipped too.
 */
export function allowedExternalRoots(entries: unknown, home: string): string[] {
    if (!Array.isArray(entries)) {
        return [];
    }
    const roots: string[] = [];
    for (const entry of entries) {
        if (typeof entry !== 'string' || entry.trim() === '') {
            continue;
        }
        const trimmed = entry.trim();
        let candidate: string;
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
            if (!/^file:\/\//i.test(trimmed)) {
                continue;
            }
            try {
                candidate = fileURLToPath(trimmed);
            } catch {
                continue;
            }
        } else {
            candidate = expandHome(trimmed, home);
        }
        if (!path.isAbsolute(candidate)) {
            continue;
        }
        try {
            roots.push(realpathSync(candidate));
        } catch {
            // Entries that don't exist can't contain a repository.
        }
    }
    return roots;
}

export function isInside(child: string, parent: string, caseInsensitive = CASE_INSENSITIVE): boolean {
    const c = caseInsensitive ? child.toLowerCase() : child;
    const p = caseInsensitive ? parent.toLowerCase() : parent;
    const relative = path.relative(p, c);
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/**
 * Finds the directory a `repo` argument refers to and returns its realpath. Relative values are
 * tried as `<root name>/<rest>` and then against each workspace folder; absolute and `~` values
 * are used as given. This only locates the directory: call {@link ensureAllowed} on the result.
 */
export function locateRepo(repo: string | undefined, workspace: WorkspaceRoot[], home: string): string {
    let candidates: string[];
    if (repo === undefined || repo === '') {
        if (workspace.length === 0) {
            throw new Error('No workspace folder is open. Pass repo as an absolute or "~/" path.');
        }
        candidates = workspace.map(root => root.path);
    } else {
        const expanded = expandHome(repo, home);
        if (path.isAbsolute(expanded)) {
            candidates = [expanded];
        } else {
            const [first, ...rest] = expanded.split(/[\\/]+/);
            candidates = [
                ...workspace.filter(root => root.name === first).map(root => path.join(root.path, ...rest)),
                ...workspace.map(root => path.join(root.path, expanded))
            ];
        }
    }
    const found = candidates.find(candidate => existsSync(candidate));
    if (found === undefined) {
        throw new Error(`Repository "${repo}" was not found.`);
    }
    return realpathSync(found);
}

/** Throws unless the realpath `dir` is inside a workspace folder or an allowed external path. */
export function ensureAllowed(dir: string, allowedRoots: string[], what: string, caseInsensitive = CASE_INSENSITIVE): void {
    if (!allowedRoots.some(root => isInside(dir, root, caseInsensitive))) {
        throw new Error(`${what} "${dir}" is outside the open workspace folders and the `
            + '"ai-features.workspaceFunctions.allowedExternalPaths" preference.');
    }
}
