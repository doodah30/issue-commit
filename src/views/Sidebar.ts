import * as vscode from 'vscode';
import * as path from 'node:path';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { readSnapshot, explainGitError } from '../services/GitService';
import { generate } from '../services/Generator';
import { Issue, Options, ChatRequest, Snapshot, ModelSettings } from '../types';
import { ConfigService, isLocal, settingsFrom } from '../services/ConfigService';
import { prepareRequest } from '../services/PromptBuilder';
import { AIError, callAI } from '../services/AIService';
import { processDiff } from '../utils/DiffProcessor';

interface Preview {
    ticket: string;
    state: Snapshot;
    settings: ModelSettings;
    request: ChatRequest;
}

export class Sidebar implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private folder?: string;
    private revision = 0;
    private readonly issues: Issue[];

    private preview?: Preview;
    private running?: AbortController;

    constructor(private readonly root: vscode.Uri, private readonly config: ConfigService) {
        this.issues = JSON.parse(readFileSync(path.join(root.fsPath, 'data', 'mockIssues.json'), 'utf8'));
    }

    resolveWebviewView(view: vscode.WebviewView) {
        this.view = view;
        const web = view.webview;
        const media = vscode.Uri.joinPath(this.root, 'media');
        web.options = { enableScripts: true, localResourceRoots: [media] };

        const listener = web.onDidReceiveMessage(async message => {
            if (this.view !== view) { return; }
            switch (message?.type) {
                case 'ready':
                    void web.postMessage({ type: 'issues', issues: this.issues });
                    await this.updateConfig('ready');
                    await this.refresh();
                    break;
                case 'saveSettings':
                case 'enterKey':
                case 'clearKey':
                    await this.updateConfig(message.type, message);
                    break;
                case 'sendAI':
                    await this.sendAI(message.ticket);
                    break;
                case 'stopAI':
                    this.running?.abort();
                    break;
                case 'discard':
                    this.preview = undefined;
                    break;
                case 'refresh':
                    await this.refresh();
                    break;
                case 'choose':
                    this.folder = message.folder;
                    await this.refresh();
                    break;
                case 'openFolder':
                    await vscode.commands.executeCommand('vscode.openFolder');
                    break;
                case 'prepareAI':
                case 'generate':
                    // 重新读取暂存区，防止沿用旧的文件列表。
                    await this.refresh({
                        language: message.language === 'en' ? 'en' : 'zh',
                        style: message.style === 'plain' ? 'plain' : 'conventional',
                        issue: this.issues.find(item => item.id === message.issue)
                    }, message.type === 'prepareAI' ? String(message.extra ?? '') : undefined);
                    break;
                case 'copy':
                    if (typeof message.text !== 'string' || !message.text.trim()) { break; }
                    try {
                        await vscode.env.clipboard.writeText(message.text);
                        void web.postMessage({ type: 'notice', text: '已复制到剪贴板' });
                    } catch {
                        void web.postMessage({ type: 'notice', text: '复制失败，请在草稿框内手动复制。' });
                    }
            }
        });
        const visible = view.onDidChangeVisibility(() => { if (view.visible && !this.running && !this.preview) { void this.refresh(); } });
        view.onDidDispose(() => {
            listener.dispose();
            visible.dispose();
            if (this.view === view) { this.view = undefined; this.revision++; this.running?.abort(); this.preview = undefined; }
        });

        const asset = (name: string) => web.asWebviewUri(vscode.Uri.joinPath(media, name)).toString();
        web.html = readFileSync(path.join(media.fsPath, 'sidebar.html'), 'utf8')
            .replaceAll('{{nonce}}', randomBytes(16).toString('hex'))
            .replaceAll('{{source}}', web.cspSource)
            .replace('{{css}}', asset('sidebar.css'))
            .replace('{{js}}', asset('sidebar.js'));
    }

    // 网页只能获得配置和“是否有密钥”。密码框和密钥读写均在宿主完成。
    private async updateConfig(action: string, input?: ModelSettings) {
        const web = this.view?.webview;
        if (!web || this.running) { return; }
        this.preview = undefined;
        let text = '';
        try {
            if (action === 'saveSettings' && input) {
                let config;
                try { config = settingsFrom(input); }
                catch (err) { throw new AIError((err as Error).message); }
                await this.config.save(config);
                text = '已保存。发送前请核对完整地址。';
            } else if (action === 'enterKey') {
                text = await this.config.enterKey() ? '密钥已保存。' : '已取消设置。';
            } else if (action === 'clearKey') {
                await this.config.clearKey();
                text = '密钥已清除。';
            }
            void web.postMessage({ type: 'config', settings: await this.config.status(), text });
        } catch (err) {
            void web.postMessage({ type: 'configError', text: err instanceof AIError ? err.message : '配置或密钥存储不可用，请检查系统凭据服务。' });
        }
    }

    // 确认时只接收一次性编号，不接受网页重新提供的正文或请求地址。
    private async sendAI(ticket: string) {
        const web = this.view?.webview;
        const selected = this.preview;
        if (!web || this.running) { return; }
        if (!selected || selected.ticket !== ticket || !this.folder) {
            void web.postMessage({ type: 'aiError', text: '预览已失效，请重新预览。' });
            return;
        }
        this.preview = undefined;
        const controller = new AbortController();
        this.running = controller;
        const current = ++this.revision;
        const folder = this.folder;
        const { settings, request, state } = selected;
        // 用户可能在预览之后继续暂存。核对前后快照，避免按旧变更写新草稿。
        const check = async () => {
            const now = await readSnapshot(folder);
            if (controller.signal.aborted) { throw new AIError('已取消生成。'); }
            if (JSON.stringify(now) !== JSON.stringify(state)) {
                throw new AIError('暂存内容已变化，请刷新后重新预览。');
            }
        };
        try {
            if (!settings.endpoint || !settings.model ||
                JSON.stringify(settings) !== JSON.stringify(this.config.settings)) {
                throw new AIError('请核对模型设置并重新预览。');
            }
            const key = await this.config.readKey(settings.endpoint);
            if (!key && !isLocal(settings.endpoint)) { throw new AIError('请先设置 API Key。'); }
            await check();
            const draft = await callAI(settings.endpoint, request, key, settings.timeout, controller);
            await check();
            if (this.revision === current) {
                void web.postMessage({ type: 'aiResult', draft, model: settings.model });
            }
        } catch (err) {
            if (this.revision === current) {
                void web.postMessage({ type: 'aiError', text: err instanceof AIError ? err.message : '读取仓库或密钥失败，请刷新后重试。' });
            }
        } finally {
            if (this.running === controller) { this.running = undefined; }
        }
    }

    async refresh(options?: Options, extra?: string) {
        const web = this.view?.webview;
        if (!web) { return; }
        this.preview = undefined;
        this.running?.abort();
        this.running = undefined;
        // 新请求发出后，较早的请求即使更晚返回，也不能覆盖新内容。
        const current = ++this.revision;
        const folders = (vscode.workspace.workspaceFolders ?? [])
            .filter(f => f.uri.scheme === 'file').map(f => ({ name: f.name, path: f.uri.fsPath }));
        const picked = folders.find(f => f.path === this.folder) ?? folders[0];
        this.folder = picked?.path;
        void web.postMessage({ type: 'loading', folders, folder: this.folder });
        if (!picked) {
            void web.postMessage({ type: 'error', text: '请先打开本地 Git 仓库文件夹。' });
            return;
        }
        try {
            const state = await readSnapshot(picked.path);
            if (current !== this.revision) { return; }
            const draft = options && extra === undefined && state.files.length ? generate(state.files, options) : undefined;
            const local = processDiff(state.patch, state.shortened, 30000);
            void web.postMessage({ type: 'snapshot', ...state, patch: local.text, notes: local.notes,
                name: path.basename(state.root), draft });
            if (options && extra !== undefined && state.files.length) {
                try {
                    const settings = this.config.settings;
                    const { request, notes } = prepareRequest(state, options, settings.model, extra);
                    const ticket = randomBytes(16).toString('hex');
                    this.preview = { ticket, state, settings, request };
                    void web.postMessage({ type: 'review', request, notes, ticket, endpoint: settings.endpoint });
                } catch (err) {
                    void web.postMessage({ type: 'aiError', text: (err as Error).message });
                }
            }
        } catch (err) {
            if (current === this.revision) {
                void web.postMessage({ type: 'error', text: explainGitError(err) });
            }
        }
    }
}
