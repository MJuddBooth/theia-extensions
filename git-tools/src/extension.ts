import * as vscode from 'vscode';
import { ChildProcess, execFile } from 'child_process';
import { realpathSync } from 'fs';
import { homedir } from 'os';
import { buildGitCommand, GIT_TOOL_NAMES, GitToolName, MAX_OUTPUT_BYTES } from './git-command';
import { allowedExternalRoots, ensureAllowed, locateRepo, WorkspaceRoot } from './repo-access';

const GIT_TIMEOUT_MS = 30_000;
const GIT_REMOTE_TIMEOUT_MS = 120_000;
const GIT_MAX_BUFFER = 4 * 1024 * 1024;

const ALLOWED_EXTERNAL_PATHS = 'ai-features.workspaceFunctions.allowedExternalPaths';

function workspaceRoots(): WorkspaceRoot[] {
    return (vscode.workspace.workspaceFolders ?? []).map(folder => ({ name: folder.name, path: realpathSync(folder.uri.fsPath) }));
}

/** Theia's allow-list. As in Theia, workspace-level values are ignored when the workspace is not trusted. */
function externalRoots(): string[] {
    const config = vscode.workspace.getConfiguration();
    const entries = vscode.workspace.isTrusted
        ? config.get<unknown>(ALLOWED_EXTERNAL_PATHS)
        : config.inspect<unknown>(ALLOWED_EXTERNAL_PATHS)?.globalValue;
    return allowedExternalRoots(entries, homedir());
}

/**
 * Resolves the repository directory. Both it and the repository top level must lie inside an open
 * workspace folder or an entry of the allowedExternalPaths preference, after resolving symlinks.
 */
async function resolveRepo(repo: string | undefined): Promise<string> {
    const workspace = workspaceRoots();
    const allowed = [...workspace.map(root => root.path), ...externalRoots()];
    const dir = locateRepo(repo, workspace, homedir());
    ensureAllowed(dir, allowed, 'Repository');
    const top = realpathSync((await runGit(dir, ['rev-parse', '--show-toplevel'], 'git_read')).trim());
    ensureAllowed(top, allowed, 'Repository top level');
    return dir;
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
            const cwd = await resolveRepo(repo);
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
