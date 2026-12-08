import * as vscode from 'vscode';
import { ChildProcess, execFile } from 'child_process';
import { existsSync, realpathSync } from 'fs';
import * as path from 'path';
import { buildGitCommand, GIT_TOOL_NAMES, GitToolName, MAX_OUTPUT_BYTES } from './git-command';

const GIT_TIMEOUT_MS = 30_000;
const GIT_REMOTE_TIMEOUT_MS = 120_000;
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
    const top = realpathSync((await runGit(real, ['rev-parse', '--show-toplevel'], 'git_read')).trim());
    if (!isInsideAnyRoot(top, roots)) {
        throw new Error(`Repository top level for "${repo}" is outside the open workspace folders.`);
    }
    return real;
}

function truncate(text: string): string {
    return text.length > MAX_OUTPUT_BYTES
        ? `${text.slice(0, MAX_OUTPUT_BYTES)}\n[output truncated at ${MAX_OUTPUT_BYTES} bytes]`
        : text;
}

function combine(stdout: string, stderr: string): string {
    return [stdout.trimEnd(), stderr.trim()].filter(part => part !== '').join('\n');
}

function runGit(cwd: string, args: string[], tool: GitToolName, token?: vscode.CancellationToken): Promise<string> {
    return new Promise((resolve, reject) => {
        const child: ChildProcess = execFile('git', args, {
            cwd,
            timeout: tool === 'git_remote' ? GIT_REMOTE_TIMEOUT_MS : GIT_TIMEOUT_MS,
            maxBuffer: GIT_MAX_BUFFER,
            env: {
                ...process.env,
                GIT_TERMINAL_PROMPT: '0',
                GIT_PAGER: 'cat',
                GIT_EDITOR: ':',
                GIT_SEQUENCE_EDITOR: ':',
                GIT_MERGE_AUTOEDIT: 'no',
                ...(tool === 'git_read' ? { GIT_OPTIONAL_LOCKS: '0' } : {})
            }
        }, (error, stdout, stderr) => {
            const code = error ? (error as NodeJS.ErrnoException).code : undefined;
            if (code === 'ENOENT') {
                reject(new Error('git is not installed or not on PATH.'));
            } else if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
                resolve(truncate(stdout) + `\n[output truncated at ${GIT_MAX_BUFFER} bytes]`);
            } else if (error && typeof error.code !== 'number') {
                reject(new Error(`git did not finish: ${error.message}`));
            } else if (error) {
                reject(new Error(`git exited with code ${error.code}:\n${truncate(combine(stdout, stderr))}`));
            } else {
                resolve(truncate(tool === 'git_read' ? stdout : combine(stdout, stderr)));
            }
        });
        // Interactive prompts read stdin; closing it makes them fail instead of hanging.
        child.stdin?.end();
        token?.onCancellationRequested(() => child.kill());
    });
}

class GitTool implements vscode.LanguageModelTool<Record<string, unknown>> {
    constructor(private readonly name: GitToolName) { }

    async invoke(
        options: vscode.LanguageModelToolInvocationOptions<Record<string, unknown>>,
        token: vscode.CancellationToken
    ): Promise<vscode.LanguageModelToolResult> {
        try {
            const { repo, subcommand, args } = options.input ?? {};
            if (repo !== undefined && typeof repo !== 'string') {
                throw new Error('repo must be a string.');
            }
            const gitArgs = buildGitCommand(this.name, subcommand, args);
            const cwd = await resolveRepo(repo, workspaceRoots());
            const output = await runGit(cwd, gitArgs, this.name, token);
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
        context.subscriptions.push(vscode.lm.registerTool(name, new GitTool(name)));
    }
}

export function deactivate(): void { }
