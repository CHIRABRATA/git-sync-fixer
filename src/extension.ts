import * as vscode from 'vscode';
import { simpleGit } from 'simple-git';

export function activate(context: vscode.ExtensionContext) {
    let disposable = vscode.commands.registerCommand('git-sync-fixer.helloWorld', async () => {
        const workspaceRoot = vscode.workspace.workspaceFolders?.[0].uri.fsPath;
        if (!workspaceRoot) return;

        const git = simpleGit(workspaceRoot);

        try {
            // 1. Force a look at the internet
            await git.fetch(); 
            
            const status = await git.status();
            
            // LOGGING FOR YOU: This shows up in the "Debug Console"
            console.log(`[GitSync Debug] Branch: ${status.current} | Behind: ${status.behind} | Ahead: ${status.ahead}`);

            // 2. The Logic
            if (status.behind > 0) {
                const selection = await vscode.window.showInformationMessage(
                    `🚀 GitSync Pro: You are ${status.behind} commits behind!`,
                    'Update Now (Pull)'
                );

                if (selection === 'Update Now (Pull)') {
                    await git.pull();
                    vscode.window.showInformationMessage("✅ Synchronized!");
                }
            } else {
                vscode.window.showInformationMessage(`✅ You are up to date on [${status.current}]`);
            }

        } catch (err) {
            vscode.window.showErrorMessage("GitSync Error: " + err);
        }
    });

    context.subscriptions.push(disposable);
}