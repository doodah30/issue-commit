import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { Change, Snapshot } from '../types';

const execute = promisify(execFile);

// 直接传参数数组，路径里的单引号、中文和空格无需手工转义。
async function git(cwd: string, ...args: string[]): Promise<string> {
    const { stdout } = await execute('git', ['--no-pager', '-c', 'core.quotePath=false', ...args], {
        cwd, windowsHide: true, timeout: 10000, maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' }
    });
    return stdout;
}

// -z 使用空字符分隔文件名，改名记录会多出一段旧路径。
export function parseChanges(raw: string): Change[] {
    const fields = raw.split('\0');
    const changes: Change[] = [];
    for (let i = 0; fields[i];) {
        const status = fields[i++][0];
        const before = /[RC]/.test(status) ? fields[i++] : undefined;
        changes.push({ status, path: fields[i++], before });
    }
    return changes;
}

export async function readSnapshot(folder: string): Promise<Snapshot> {
    const root = (await git(folder, 'rev-parse', '--show-toplevel')).trimEnd();
    let branch = (await git(root, 'branch', '--show-current')).trim();
    if (!branch) {
        branch = 'HEAD @ ' + (await git(root, 'rev-parse', '--short', 'HEAD')).trim();
    }

    // --cached 仅比较暂存区和上次提交。第一次提交前也能读取。
    const diff = ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '-M'];
    const files = parseChanges(await git(root, ...diff, '--name-status', '-z', '--'));
    const limit = 30000;
    let patch = '';
    let patchId = '';
    let shortened = false;
    if (files.length) {
        try {
            // 固定补丁路径前缀，避免用户设置 diff.noprefix 时漏掉仓库根目录的 .env。
            const raw = await git(root, ...diff, '--src-prefix=a/', '--dst-prefix=b/', '--patch', '--');
            // 对完整补丁做指纹比较，预览截断区之外的变化也会使旧预览失效。
            patchId = createHash('sha256').update(raw).digest('hex');
            patch = raw.slice(0, limit).replace(/\r\n/g, '\n');
            shortened = raw.length > limit;
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') { throw err; }
            patch = '差异超过 8 MiB，请在 VS Code 源代码管理中按文件查看。';
            shortened = true;
        }
    }
    return { root, branch, files, patch, shortened, patchId };
}

export function explainGitError(err: unknown): string {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT') { return '找不到 Git 或文件夹。请检查 Git 安装和文件夹路径。'; }
    if (/not a git repository/i.test(e.message)) { return '当前文件夹不在 Git 仓库中。请打开练习仓库或自己的项目。'; }
    if (/dubious ownership/i.test(e.message)) { return 'Git 无法确认仓库所有权，请核实该文件夹的来源与权限。'; }
    return '读取暂存区失败。请在该文件夹运行 git status 检查仓库，然后刷新。';
}
