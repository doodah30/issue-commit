// 用替身测试剪贴板，不会覆盖电脑上真正的剪贴板。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

test('复制使用编辑后的文本，空白忽略，失败提供手动复制提示', async () => {
    const writes = [];
    const messages = [];
    const disposable = { dispose() {} };
    const vscode = {
        Uri: { joinPath: (uri, name) => ({ fsPath: path.join(uri.fsPath, name) }) },
        env: { clipboard: { writeText: async text => { writes.push(text); } } }
    };
    let receive;
    const fakeView = {
        webview: {
            cspSource: 'test',
            asWebviewUri: uri => uri.fsPath,
            onDidReceiveMessage: fn => { receive = fn; return disposable; },
            postMessage: msg => messages.push(msg)
        },
        onDidChangeVisibility: () => disposable,
        onDidDispose: () => disposable
    };
    const load = Module._load;
    let Sidebar;
    try {
        Module._load = function (id, ...args) {
            return id === 'vscode' ? vscode : load.call(this, id, ...args);
        };
        Sidebar = require('../out/views/Sidebar').Sidebar;
    } finally {
        Module._load = load;
    }
    new Sidebar({ fsPath: path.resolve(__dirname, '..') }).resolveWebviewView(fakeView);
    assert.ok(!fakeView.webview.html.includes('{{'));
    await receive({ type: 'copy', text: '   ' });
    await receive({ type: 'copy', text: '我的草稿\n第二行' });
    assert.deepEqual(writes, ['我的草稿\n第二行']);
    assert.match(messages.at(-1).text, /已复制/);
    vscode.env.clipboard.writeText = async () => { throw new Error('unavailable'); };
    await receive({ type: 'copy', text: '草稿' });
    assert.match(messages.at(-1).text, /手动复制/);
});
