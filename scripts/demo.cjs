// 只创建新目录，不重置或覆盖已有的练习项目。
const { existsSync, mkdirSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { execFileSync } = require('node:child_process');

const cwd = resolve(__dirname, '..', 'demo-workspace');
if (existsSync(cwd)) {
    console.log('已保留现有练习目录。需要新练习时先将原目录改名。');
    process.exit(0);
}
mkdirSync(cwd);
const git = (...args) => execFileSync('git', [
    '-c', 'core.hooksPath=.git/unused-hooks', '-c', 'core.autocrlf=false',
    '-c', 'commit.gpgSign=false', '-c', 'user.name=Demo', '-c', 'user.email=demo@example.invalid',
    ...args
], { cwd, windowsHide: true });
git('init', '-b', 'main');
const code = [
    '#include <iostream>',
    '',
    'int main() {',
    '    int a, b;',
    '    if (!(std::cin >> a >> b)) return 1;',
    "    std::cout << a / b << '\\n';",
    '    return 0;',
    '}', ''
];
const write = () => writeFileSync(join(cwd, 'calculator.cpp'), code.join('\n'));
write();
git('add', 'calculator.cpp');
git('commit', '-m', 'Add integer division example');
code.splice(5, 0,
    '    if (b == 0) {',
    '        std::cerr << "Division by zero\\n";',
    '        return 1;',
    '    }'
);
write();
git('add', 'calculator.cpp');
code.unshift('// Local note: this line is NOT staged.');
write();
console.log('练习仓库已就绪', cwd);
