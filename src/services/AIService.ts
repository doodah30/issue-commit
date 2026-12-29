import { ChatRequest } from '../types';

function httpProblem(status: number): string {
    if (status === 401 || status === 403) { return '请检查 API Key 和模型权限。'; }
    if (status === 429) { return '请求过于频繁或额度不足，请检查用量后再试。'; }
    if (status === 404) { return '请核对服务地址、版本路径和模型 ID。'; }
    if ([400, 413, 422].includes(status)) { return '请检查模型、输入长度和接口兼容性。'; }
    if (status >= 500) { return '服务端暂时不可用，请稍后重试。'; }
    return '请核对模型服务配置。';
}

// 一个请求只生成一次。这里不自动重试，避免重复计费或重复发送代码。
export async function callAI(endpoint: string, request: ChatRequest, key: string,
                             timeoutSeconds: number, controller: AbortController): Promise<string> {
    // 1. 请求头标明发送 JSON。密钥仅放在认证头，不能写进提示词或日志。
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (key) { headers.Authorization = 'Bearer ' + key; }

    // 2. 超时和手动取消共用一个信号，等待响应体期间同样可以取消。
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutSeconds * 1000);
    try {
        // 3. 把预览过的对象转为 JSON 字符串。禁止重定向，以免数据被转发到其他地址。
        const response = await fetch(endpoint, {
            method: 'POST', headers, body: JSON.stringify(request),
            signal: controller.signal, redirect: 'error'
        });

        // 4. HTTP 有响应不代表生成成功。不要直接展示可能含有敏感信息的服务端报错。
        if (!response.ok) {
            void response.body?.cancel().catch(() => {});
            throw new AIError('HTTP ' + response.status + ' · ' + httpProblem(response.status));
        }

        // 5. 解析 Chat Completions 非流式响应，只取第一条候选的正文。
        let data;
        try { data = await response.json(); }
        catch { throw new AIError('返回内容不是有效 JSON，请检查接口地址。'); }
        const text = data?.choices?.[0]?.message?.content;
        if (typeof text !== 'string' || !text.trim()) {
            throw new AIError('没有收到有效草稿，请检查模型是否支持非流式 Chat Completions。');
        }
        if (data.choices[0].finish_reason === 'length') {
            throw new AIError('模型输出被截断，请缩短输入后重试。');
        }
        return text.trim();
    } catch (error) {
        if (timedOut) { throw new AIError('生成超时，请调整超时设置或稍后重试。'); }
        if (controller.signal.aborted) { throw new AIError('已取消生成。'); }
        if (error instanceof AIError) { throw error; }
        throw new AIError('连接失败，请检查网络、服务地址或本机模型是否已启动。');
    } finally {
        clearTimeout(timer);
    }
}

export class AIError extends Error {}
