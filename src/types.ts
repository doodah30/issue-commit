export interface Issue {
    id: number;
    kind: 'fix' | 'feat' | 'docs';
    title: string;
    en: string;
    body: string;
}

export interface Change {
    path: string;
    status: string;
    before?: string;
}

export interface Snapshot {
    root: string;
    branch: string;
    files: Change[];
    patch: string;
    shortened: boolean;
    patchId: string;
}

export interface Options {
    language: 'zh' | 'en';
    style: 'conventional' | 'plain';
    issue?: Issue;
}

// 这些字段可以展示在侧边栏。密钥只在扩展宿主中单独读取。
export interface ModelSettings {
    endpoint: string;
    model: string;
    timeout: number; // 单位为秒
}

export interface ChatRequest {
    model: string;
    messages: { role: 'system' | 'user'; content: string }[];
    stream: false;
}
