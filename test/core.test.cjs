const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readSnapshot, explainGitError } = require('../out/services/GitService');
const { generate } = require('../out/services/Generator');
const [issue] = require('../data/mockIssues.json');

const opts = { style: 'conventional', language: 'zh' };
test('规则生成支持双语、格式、示例关联和无关联', () => {
    const files = [{ path: 'calculator.cpp', status: 'M' }];
    assert.equal(generate(files, opts), 'chore: 更新 calculator.cpp');
    assert.equal(generate(files, { ...opts, issue }), 'fix: 修复除零异常 (#12)\n\n更新 calculator.cpp');
    assert.equal(generate(files, { ...opts, issue, language: 'en', style: 'plain' }),
        'Handle division by zero (#12)\n\nUpdate calculator.cpp');
    assert.equal(generate([{ status: 'A', path: '说明.md' }], opts), 'docs: 新增 说明.md');
    assert.match(generate([{ status: 'D', path: 'old.cpp' }], opts), /删除/);
    assert.match(generate([...files, ...files, ...files], opts), /等 3 个文件/);
    assert.throws(() => generate([], opts), /暂存/);
});

test('真实 Git 仓库，含中文、空格和单引号', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "issuecommit 中文's "));
    t.after(() => {
        if (path.dirname(dir) === path.resolve(os.tmpdir()) && path.basename(dir).startsWith("issuecommit 中文's ")) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
    const git = (...args) => execFileSync('git', [
        '-c', 'core.autocrlf=false', '-c', 'core.hooksPath=.git/no-hooks', '-c', 'commit.gpgSign=false',
        '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args
    ], { cwd: dir, windowsHide: true });
    const file = "计算器's test.cpp";
    const write = text => fs.writeFileSync(path.join(dir, file), text);
    await assert.rejects(readSnapshot(dir), e => /Git 仓库/.test(explainGitError(e)));
    git('init', '-b', 'main');
    assert.equal((await readSnapshot(dir)).files.length, 0);
    write('initial\n');
    git('add', file);
    const first = await readSnapshot(dir);
    assert.equal(first.branch, 'main');
    assert.equal(first.files[0].path, file);
    assert.equal(first.files[0].status, 'A');
    git('commit', '-m', 'base');
    write('staged\n');
    git('add', file);
    write('unstaged\n');
    const sub = path.join(dir, 'sub');
    fs.mkdirSync(sub);
    const snap = await readSnapshot(sub);
    assert.equal(snap.files[0].status, 'M');
    assert.match(snap.patch, /\+staged/);
    assert.doesNotMatch(snap.patch, /unstaged/);
    write('initial\n');
    git('add', file);
    git('mv', file, 'new.cpp');
    const rename = await readSnapshot(dir);
    assert.equal(rename.files[0].before, file);
    assert.equal(rename.files[0].path, 'new.cpp');
    fs.writeFileSync(path.join(dir, 'large.txt'), 'x'.repeat(40000));
    git('add', 'large.txt');
    assert.equal((await readSnapshot(dir)).shortened, true);
});
