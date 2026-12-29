// 学习用的 HTTP 服务，只在本机回环地址监听。没有模型，不保存或打印代码。
const http = require('node:http');
const server = http.createServer(async (req, res) => {
    const reply = (status, data) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(data));
    };
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { return reply(404, {}); }
    if (req.headers.authorization) { return reply(400, {}); }
    try {
        let body = '';
        req.setEncoding('utf8');
        for await (const chunk of req) {
            body += chunk;
            if (body.length > 100000) { return reply(413, {}); }
        }
        const { model, messages } = JSON.parse(body);
        if (model !== 'demo-echo' || !messages[1].content.includes('diff --git ')) { return reply(400, {}); }
        const en = messages[0].content.includes('Write in English');
        const example = messages[1].content.includes('Division by zero');
        const content = (en ? '[Simulation] ' : '【模拟响应】') + (example
            ? (en ? 'Check the divisor before integer division' : '在执行整数除法前检查除数')
            : (en ? 'Received staged changes' : '已收到暂存区差异'));
        console.log('收到一条请求，返回演示文本。');
        reply(200, { choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] });
    } catch { reply(400, {}); }
});
server.on('error', () => { console.error('启动失败，请检查 18732 端口是否被占用。'); process.exitCode = 1; });
server.listen(18732, '127.0.0.1', () => {
    console.log('模拟地址 http://127.0.0.1:18732/v1  |  模型 demo-echo  |  不填密钥  |  Ctrl+C 停止');
});
