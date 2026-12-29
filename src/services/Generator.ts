import { Change, Options } from '../types';

// V0.1 只根据文件列表、状态和手选的示例标题组装草稿，不推断代码语义。
export function generate(files: Change[], options: Options): string {
    if (!files.length) { throw new Error('请先暂存文件'); }
    const { issue, language, style } = options;
    const zh = language === 'zh';
    const all = (status: string) => files.every(file => file.status === status);
    const verb = all('A') ? ['新增', 'Add'] : all('D') ? ['删除', 'Remove']
        : all('R') ? ['重命名', 'Rename'] : ['更新', 'Update'];
    const paths = files.slice(0, 2).map(f => f.path.replace(/[\r\n\t]/g, ' ')).join(zh ? '、' : ', ');
    const tail = files.length > 2 ? (zh ? ' 等 ' + files.length + ' 个文件' : ' and ' + (files.length - 2) + ' more') : '';
    const summary = verb[zh ? 0 : 1] + ' ' + paths + tail;
    const kind = issue?.kind ?? (files.every(f => /\.md$/i.test(f.path)) ? 'docs' : 'chore');
    const prefix = style === 'conventional' ? kind + ': ' : '';
    if (!issue) { return prefix + summary; }
    const title = zh ? issue.title : issue.en;
    return prefix + title + ' (#' + issue.id + ')\n\n' + summary;
}
