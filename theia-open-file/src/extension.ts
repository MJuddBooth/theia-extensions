import * as vscode from 'vscode';
import { realpathSync } from 'fs';
import { resolveFilePath, toRange, WorkspaceRoot } from './resolve-path';

function workspaceRoots(): WorkspaceRoot[] {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 0) {
        throw new Error('No workspace folder is open.');
    }
    return folders.map(folder => ({ name: folder.name, path: realpathSync(folder.uri.fsPath) }));
}

class OpenFileTool implements vscode.LanguageModelTool<Record<string, unknown>> {
    async invoke(
        options: vscode.LanguageModelToolInvocationOptions<Record<string, unknown>>,
        _token: vscode.CancellationToken
    ): Promise<vscode.LanguageModelToolResult> {
        try {
            const input = options.input ?? {};
            const abs = resolveFilePath(input.path, workspaceRoots());
            const requested = toRange(input);
            const uri = vscode.Uri.file(abs);
            let message: string;
            try {
                const doc = await vscode.workspace.openTextDocument(uri);
                const range = toRange(input, doc.lineCount);
                let selection: vscode.Range | undefined;
                if (range) {
                    const startChar = Math.min(range.startChar, doc.lineAt(range.startLine).text.length);
                    const endChar = Math.min(range.endChar, doc.lineAt(range.endLine).text.length);
                    selection = new vscode.Range(range.startLine, startChar, range.endLine, endChar);
                }
                await vscode.window.showTextDocument(doc, {
                    selection,
                    preview: input.preview === true,
                    preserveFocus: input.preserveFocus === true
                });
                message = selection === undefined
                    ? `Opened ${abs}.`
                    : selection.start.line === selection.end.line
                        ? `Opened ${abs} at line ${selection.start.line + 1}.`
                        : `Opened ${abs} with lines ${selection.start.line + 1}-${selection.end.line + 1} selected.`;
            } catch {
                await vscode.commands.executeCommand('vscode.open', uri);
                message = requested === undefined
                    ? `Opened ${abs}.`
                    : `Opened ${abs} without a selection (not shown in a text editor).`;
            }
            return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(message)]);
        } catch (error) {
            return new vscode.LanguageModelToolResult([
                new vscode.LanguageModelTextPart(`Error: ${(error as Error).message}`)
            ]);
        }
    }
}

export function activate(context: vscode.ExtensionContext): void {
    context.subscriptions.push(vscode.lm.registerTool('open_file', new OpenFileTool()));
}

export function deactivate(): void { }
