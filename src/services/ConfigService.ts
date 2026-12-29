import * as vscode from 'vscode';
import { ModelSettings } from '../types';

const settingsId = 'issuecommit.model.v2';
const keyId = 'issuecommit.credential.v2';
const empty: ModelSettings = { endpoint: '', model: '', timeout: 45 };

export function isLocal(endpoint: string): boolean {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(endpoint).hostname);
}

// 既接受带版本号的 Base URL，也接受完整 Chat Completions 路径。
export function settingsFrom(input: ModelSettings): ModelSettings {
    let url: URL;
    try { url = new URL(input.endpoint.trim()); }
    catch { throw new Error('请填写含 https:// 的完整服务地址。'); }
    if (url.username || url.password || url.search || url.hash ||
        !(url.protocol === 'https:' || (url.protocol === 'http:' && isLocal(url.href)))) {
        throw new Error('地址不能含账号、密码、查询参数或片段。仅本机服务允许 HTTP。');
    }
    const base = url.pathname.replace(/\/+$/, '');
    url.pathname = base.endsWith('/chat/completions') ? base : base + '/chat/completions';
    const model = input.model.trim();
    if (!model || model.length > 160 || /[\s\x00-\x1f]/.test(model)) {
        throw new Error('请填写服务商提供的模型 ID，不能含空格。');
    }
    if (!Number.isInteger(input.timeout) || input.timeout < 5 || input.timeout > 180) {
        throw new Error('超时时间请填 5 到 180 之间的整数秒。');
    }
    return { endpoint: url.href, model, timeout: input.timeout };
}

export class ConfigService {
    constructor(private readonly context: vscode.ExtensionContext) {}

    // 从扩展存储读取配置，防止仓库内的配置文件改变请求目的地。
    get settings(): ModelSettings {
        return this.context.globalState.get<ModelSettings>(settingsId) ?? empty;
    }

    async save(config: ModelSettings) {
        if (this.settings.endpoint !== config.endpoint) { await this.clearKey(); }
        await this.context.globalState.update(settingsId, config);
    }

    async readKey(endpoint: string): Promise<string> {
        const value = await this.context.secrets.get(keyId);
        if (!value) { return ''; }
        const saved = JSON.parse(value);
        // 即使多个窗口同时修改设置，也不能把密钥发到另一个地址。
        return saved.endpoint === endpoint ? saved.key : '';
    }

    async status() {
        const config = this.settings;
        return { ...config, local: !!config.endpoint && isLocal(config.endpoint),
            hasKey: !!(await this.readKey(config.endpoint)) };
    }

    async enterKey() {
        const { endpoint } = this.settings;
        if (!endpoint) { throw new Error('请先保存模型设置。'); }
        // 输入框属于 VS Code，侧边栏的网页脚本接触不到密钥。
        const value = await vscode.window.showInputBox({
            title: 'IssueCommit · 设置 API Key',
            prompt: '仅用于 ' + endpoint + '，请核对地址。只填密钥，不加 Bearer。',
            password: true, ignoreFocusOut: true,
            validateInput: text => /^[\x21-\x7e]+$/.test(text.trim()) ? undefined : '请输入不含空格的密钥。'
        });
        if (value === undefined) { return false; }
        await this.context.secrets.store(keyId, JSON.stringify({ endpoint, key: value.trim() }));
        return true;
    }

    clearKey() { return this.context.secrets.delete(keyId); }
}
