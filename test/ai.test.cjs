const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { callAI } = require('../out/services/AIService');
const { prepareRequest } = require('../out/services/PromptBuilder');
const { processDiff, mask } = require('../out/utils/DiffProcessor');
const issue = require('../data/mockIssues.json')[0];
const state = {patch: 'diff --git a/c.cpp b/c.cpp\r\n+if (b == 0) return 1;\r\n+apiKey="fake-private"\n', shortened:false};
const opts = {language:'zh',style:'conventional',issue};
const request = prepareRequest(state,opts,'sample','只写一行').request;

test('提示词含真实差异、所选 Issue 和补充需求，遮盖常见敏感字段', () => {
    const json = JSON.stringify(request);
    for(const x of ['if (b == 0)', issue.title, issue.body,'只写一行','Conventional Commits','[已遮盖]']) {
        assert.ok(json.includes(x));
    }
    assert.doesNotMatch(json,/fake-private|\\r/);
    const plain = prepareRequest(state,{language:'en',style:'plain'},'test','').request;
    assert.match(plain.messages[0].content,/Write in English/);
    assert.doesNotMatch(JSON.stringify(plain), /#12/);
    assert.doesNotMatch(mask('Bearer test-value\n-----BEGIN PRIVATE KEY-----\nsecret-value\n-----END PRIVATE KEY-----'),/test-value|secret-value/);
});
test('敏感文件、二进制补丁、超长差异与空输入', () => {
    const hidden = 'diff --git a/.env b/.env\n+PRIVATE\n' +
        'diff --git a/a.png b/a.png\nBinary files a/a.png and b/a.png differ\n';
    const {text,notes} = processDiff(hidden + state.patch, false, 35);
    assert.equal(text.length,35);
    assert.doesNotMatch(text,/PRIVATE|png/);
    assert.match(notes.join(' '),/过滤 2.*省略/);
    assert.throws(()=>prepareRequest({patch:hidden},opts,'x',''),/没有可发送/);
    assert.throws(()=>prepareRequest({patch:''},opts,'x',''),/没有可发送/);
});
test('实际 HTTP 往返，请求头、正文与非流式解析', async t => {
    let captured;
    const server = http.createServer(async (req,res) => {
        let raw='';
        for await(const chunk of req) raw+=chunk;
        captured = {auth:req.headers.authorization,body:JSON.parse(raw),method:req.method};
        res.end(JSON.stringify({choices:[{message:{content:'  fix: 检查除数  '}}]}));
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(()=>server.close());
    const result=await callAI('http://127.0.0.1:'+server.address().port+'/v1/chat/completions',request,'fake-test-key',5,new AbortController());
    assert.equal(result,'fix: 检查除数');
    assert.deepEqual(captured,{method:'POST',auth:'Bearer fake-test-key',body:request});
});
test('错误状态、无效响应、超时与取消均不会被当作草稿', async t => {
    const run = (controller=new AbortController())=>callAI('https://example.invalid',request,'',0.02,controller);
    t.after(()=>{ global.fetch=original; });
    const original=global.fetch;
    for (const status of [400,401,403,404,429,500]) {
        global.fetch=async()=>new Response('secret-test',{status});
        await assert.rejects(run(),err=>err.message.includes('HTTP '+status) && !err.message.includes('secret-test'));
    }
    global.fetch=async()=>new Response('oops');
    await assert.rejects(run(),/JSON/);
    global.fetch=async()=>Response.json({choices:[]});
    await assert.rejects(run(),/没有收到/);
    global.fetch=async(_,init)=>new Promise((_,reject)=>init.signal.addEventListener('abort',reject));
    await assert.rejects(run(),/超时/);
    const ctl=new AbortController();
    const result=run(ctl);
    ctl.abort();
    await assert.rejects(result,/已取消/);
});
