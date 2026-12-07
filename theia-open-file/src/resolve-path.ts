import { existsSync, realpathSync, statSync } from 'fs';
import { homedir } from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';

export interface WorkspaceRoot {
    name: string;
    path: string;
}

export interface ZeroBasedRange {
    startLine: number;
    startChar: number;
    endLine: number;
    endChar: number;
}

function isInside(child: string, parent: string): boolean {
    const relative = path.relative(parent, child);
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function candidatePaths(input: string, roots: WorkspaceRoot[]): string[] {
    if (input.startsWith('file://')) {
        return [fileURLToPath(input)];
    }
    let expanded = input;
    if (expanded === '~' || expanded.startsWith('~/')) {
        expanded = path.join(homedir(), expanded.slice(1));
    }
    if (path.isAbsolute(expanded)) {
        return [expanded];
    }
    const candidates: string[] = [];
    const [first, ...rest] = expanded.split(/[\\/]+/);
    for (const root of roots) {
        if (root.name === first && rest.length > 0) {
            candidates.push(path.join(root.path, ...rest));
        }
    }
    for (const root of roots) {
        candidates.push(path.join(root.path, expanded));
    }
    return candidates;
}

/**
 * Resolves a tool path argument to the realpath of an existing file inside one of the given
 * workspace roots (which must themselves be realpaths). Throws for anything else.
 */
export function resolveFilePath(input: unknown, roots: WorkspaceRoot[]): string {
    if (typeof input !== 'string' || input.trim() === '') {
        throw new Error('path must be a non-empty string.');
    }
    if (roots.length === 0) {
        throw new Error('No workspace folder is open.');
    }
    const found = candidatePaths(input, roots).find(candidate => existsSync(candidate));
    if (found === undefined) {
        throw new Error(`File "${input}" was not found in the open workspace folders.`);
    }
    const real = realpathSync(found);
    if (!roots.some(root => isInside(real, root.path))) {
        throw new Error(`File "${input}" is outside the open workspace folders.`);
    }
    if (!statSync(real).isFile()) {
        throw new Error(`"${input}" is a directory, not a file.`);
    }
    return real;
}

function positiveInt(args: Record<string, unknown>, key: string): number | undefined {
    const value = args[key];
    if (value === undefined || value === null) {
        return undefined;
    }
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
        throw new Error(`${key} must be a positive integer (1-based).`);
    }
    return value;
}

/**
 * Converts 1-based line/column arguments to a 0-based range. Returns undefined when line is
 * absent. Lines are clamped to lineCount when given; columns are left for the caller to clamp.
 * When endLine is given without endColumn, endChar is Number.MAX_SAFE_INTEGER (end of line).
 */
export function toRange(args: Record<string, unknown>, lineCount?: number): ZeroBasedRange | undefined {
    const line = positiveInt(args, 'line');
    const column = positiveInt(args, 'column') ?? 1;
    const endLine = positiveInt(args, 'endLine');
    const endColumn = positiveInt(args, 'endColumn');
    if (line === undefined) {
        if (endLine !== undefined || endColumn !== undefined) {
            throw new Error('endLine and endColumn require line.');
        }
        return undefined;
    }
    const maxLine = lineCount === undefined ? Number.MAX_SAFE_INTEGER : Math.max(0, lineCount - 1);
    const clamp = (l: number) => Math.min(l - 1, maxLine);
    let start = { line: clamp(line), char: column - 1 };
    let end = {
        line: clamp(endLine ?? line),
        char: endColumn !== undefined ? endColumn - 1 : endLine !== undefined ? Number.MAX_SAFE_INTEGER : column - 1
    };
    if (end.line < start.line || (end.line === start.line && end.char < start.char)) {
        [start, end] = [end, start];
    }
    return { startLine: start.line, startChar: start.char, endLine: end.line, endChar: end.char };
}
