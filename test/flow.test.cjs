const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

const db = new Map(), vault = new Map();
const context = {
    globalState:{ get:k=>db.get(k), update:(k,v)=>db.set(k,v) },
    secrets:{ get:k=>vault.get(k), store:(k,v)=>vault.set(k,v), delete:k=>vault.delete(k) }
};
const fakeVS = {
    window:{showInputBox:async opts=>{assert.ok(opts.password);return 'fake-key';}},
    Uri:{joinPath:(root,name)=>({fsPath:path.join(root.fsPath,name)})},
    workspace:{workspaceFolders:[{uri:{scheme:'file',fsPath:'/mock'}}]}
};
const oldLoad = Module._load;
Module._load = function(id,...args){return id==='vscode'?fakeVS:oldLoad.call(this,id,...args);};
const {ConfigService,settingsFrom} = require('../out/services/ConfigService');
const {Sidebar} = require('../out/views/Sidebar');
Module._load=oldLoad;
const config=new ConfigService(context);
const values={endpoint:'https://example.invalid/v1/',model:'test-model',timeout:45};

test('地址校验，密钥仅存入秘密存储并限定到单一地址', async()=>{
    const valid=settingsFrom(values);
    assert.equal(valid.endpoint,'https://example.invalid/v1/chat/completions');
    assert.deepEqual(settingsFrom(valid),valid);
    for(const endpoint of ['http://example.invalid','https://example.invalid?key=123','https://user@example.invalid','file:///abc']){
        assert.throws(()=>settingsFrom({...values,endpoint}));
    }
    assert.throws(()=>settingsFrom({...values,timeout:0}));
    assert.equal(settingsFrom({...values,endpoint:'http://127.0.0.1:18999/v1'}).endpoint,'http://127.0.0.1:18999/v1/chat/completions');
    await config.save(valid);
    await config.enterKey();
    assert.equal(await config.readKey(valid.endpoint),'fake-key');
    assert.equal(await config.readKey('https://another.invalid'),'');
    assert.doesNotMatch(JSON.stringify([await config.status(),...db.values()]),/fake-key/);
    await config.save(settingsFrom({...values,endpoint:'https://another.invalid'}));
    assert.equal(vault.size,0);
});
test('预览不联网，确认只发一次，变更后旧预览不能发送，网页拿不到密钥', async t=>{
    const git = require('../out/services/GitService');
    const original = global.fetch, snapshot = git.readSnapshot;
    t.after(()=>{global.fetch=original; git.readSnapshot=snapshot;});
    let revision='a', sent=0, receive;
    const messages=[];
    const disposable={dispose(){}};
    git.readSnapshot=async()=>({root:'/mock',branch:'main',patchId:revision,files:[{status:'M',path:'x'}],
        patch:'diff --git a/x b/x\n+password=test-secret\n',shortened:false});
    global.fetch=async(url,init)=>{
        sent++;
        assert.equal(init.headers.Authorization,'Bearer fake-key');
        assert.equal(init.redirect,'error');
        assert.equal(url,settingsFrom(values).endpoint);
        return Response.json({choices:[{message:{content:'ok'}}]});
    };
    await config.save(settingsFrom(values));
    await config.enterKey();
    const ui=new Sidebar({fsPath:path.resolve(__dirname,'..')},config);
    ui.resolveWebviewView({
        webview:{cspSource:'test',asWebviewUri:v=>v.fsPath,postMessage:m=>messages.push(m),
            onDidReceiveMessage:fn=>{receive=fn;return disposable;}},
        onDidChangeVisibility:()=>disposable,onDidDispose:()=>disposable
    });
    await receive({type:'ready'});
    await receive({type:'prepareAI',issue:12});
    assert.equal(sent,0);
    const first=messages.at(-1);
    assert.equal(first.type,'review');
    revision='b';
    await receive({type:'sendAI',ticket:first.ticket});
    assert.equal(sent,0);
    assert.match(messages.at(-1).text,/暂存内容已变化/);
    await receive({type:'prepareAI',issue:12});
    const ticket=messages.at(-1).ticket;
    await receive({type:'sendAI',ticket});
    assert.equal(messages.at(-1).draft,'ok');
    await receive({type:'sendAI',ticket});
    assert.equal(sent,1);
    assert.doesNotMatch(JSON.stringify(messages),/fake-key|test-secret/);
});
