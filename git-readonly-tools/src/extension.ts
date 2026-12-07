import * as vscode from 'vscode';
import { ChildProcess, execFile } from 'child_process';
import { existsSync, realpathSync } from 'fs';
import * as path from 'path';
import { buildGitArgs, GIT_TOOL_NAMES, GitToolName, MAX_OUTPUT_BYTES } from './git-args';

const GIT_TIMEOUT_MS = 20_000;
const GIT_MAX_BUFFER = 4 * 1024 * 1024;

function workspaceRoots(): string[] {
    return (vscode.workspace.workspaceFolders ?? []).map(folder => realpathSync(folder.uri.fsPath));
}

function isInside(child: string, parent: string): boolean {
    const relative = path.relative(parent, child);
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function isInsideAnyRoot(dir: string, roots: string[]): boolean {
    return roots.some(root => isInside(dir, root));
}

/**
 * Resolves the repository directory. The directory must exist, and both it and the repository
 * top level must lie inside an open workspace folder. Anything else is rejected.
 */
async function resolveRepo(repo: string | undefined, roots: string[]): Promise<string> {
    if (roots.length === 0) {
        throw new Error('No workspace folder is open.');
    }
    const candidates = repo === undefined || repo === ''
        ? roots
        : path.isAbsolute(repo)
            ? [repo]
            : roots.map(root => path.join(root, repo));
    const found = candidates.find(candidate => existsSync(candidate));
    if (found === undefined) {
        throw new Error(`Repository "${repo}" was not found in the open workspace folders.`);
    }
    const real = realpathSync(found);
    if (!isInsideAnyRoot(real, roots)) {
        throw new Error(`Repository "${repo}" is outside the open workspace folders.`);
    }
    const top = realpathSync((await runGit(real, ['rev-parse', '--show-toplevel'])).trim());
    if (!isInsideAnyRoot(top, roots)) {
        throw new Error(`Repository top level for "${repo}" is outside the open workspace folders.`);
    }
    return real;
}

function runGit(cwd: string, args: string[], token?: vscode.CancellationToken): Promise<string> {
    return new Promise((resolve, reject) => {
        const child: ChildProcess = execFile('git', args, {
            cwd,
            timeout: GIT_TIMEOUT_MS,
            maxBuffer: GIT_MAX_BUFFER,
            env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat' }
        }, (error, stdout, stderr) => {
            if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
                reject(new Error('git is not installed or not on PATH.'));
                return;
            }
            if (error && typeof error.code !== 'number') {
                reject(new Error(`git did not finish: ${error.message}`));
                return;
            }
            if (error) {
                reject(new Error(`git exited with code ${error.code}: ${stderr.trim() || stdout.trim()}`));
                return;
            }
            resolve(stdout.length > MAX_OUTPUT_BYTES
                ? `${stdout.slice(0, MAX_OUTPUT_BYTES)}\n[output truncated at ${MAX_OUTPUT_BYTES} bytes]`
                : stdout);
        });
        token?.onCancellationRequested(() => child.kill());
    });
}

class GitReadOnlyTool implements vscode.LanguageModelTool<Record<string, unknown>> {
    constructor(private readonly name: GitToolName) { }

    async invoke(
        options: vscode.LanguageModelToolInvocationOptions<Record<string, unknown>>,
        token: vscode.CancellationToken
    ): Promise<vscode.LanguageModelToolResult> {
        try {
            const { repo, ...args } = options.input ?? {};
            if (repo !== undefined && typeof repo !== 'string') {
                throw new Error('repo must be a string.');
            }
            const gitArgs = buildGitArgs(this.name, args);
            const cwd = await resolveRepo(repo, workspaceRoots());
            const output = await runGit(cwd, gitArgs, token);
            return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(output || '(no output)')]);
        } catch (error) {
            return new vscode.LanguageModelToolResult([
                new vscode.LanguageModelTextPart(`Error: ${(error as Error).message}`)
            ]);
        }
    }
}

export function activate(context: vscode.ExtensionContext): void {
    for (const name of GIT_TOOL_NAMES) {
        context.subscriptions.push(vscode.lm.registerTool(name, new GitReadOnlyTool(name)));
    }
}

export function deactivate(): void { }
