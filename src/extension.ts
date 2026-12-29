import * as vscode from 'vscode';
import { ConfigService } from './services/ConfigService';
import { Sidebar } from './views/Sidebar';

// 扩展被激活时注册视图与命令，具体工作交给 Sidebar。
export function activate(context: vscode.ExtensionContext) {
    const sidebar = new Sidebar(context.extensionUri, new ConfigService(context));
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider('issuecommit.assistant', sidebar, {
            webviewOptions: { retainContextWhenHidden: true }
        }),
        vscode.commands.registerCommand('issuecommit.open', () =>
            vscode.commands.executeCommand('issuecommit.assistant.focus')),
        vscode.commands.registerCommand('issuecommit.refresh', () => sidebar.refresh()),
        vscode.workspace.onDidChangeWorkspaceFolders(() => sidebar.refresh())
    );
}
