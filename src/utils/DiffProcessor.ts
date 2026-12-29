// 基础遮盖规则只覆盖常见写法。正式发送前仍需由用户核对完整输入。
export function mask(text: string): string {
    return text
        .replace(/-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\n]*PRIVATE KEY-----|$)/g, '[已遮盖私钥]')
        .replace(/\b(?:Bearer|Basic)\s+[^\s"',;]+/gi, '[已遮盖认证信息]')
        .replace(/((?:api[_-]?key|access[_-]?key|token|password|passwd|secret|authorization)["']?\s*[:=]\s*).+$/gim, '$1[已遮盖]')
        .replace(/\b(?:sk-[\w-]{10,}|gh[pousr]_\w{10,}|github_pat_\w{10,}|AKIA[A-Z0-9]{16})/g, '[已遮盖]')
        .replace(/(https?:\/\/)[^/\s]+@/gi, '$1[已遮盖]@');
}

// 只处理补丁文本。工作区绝对路径、分支、用户名都无需提供给模型。
export function processDiff(patch: string, shortened: boolean, limit = 12000) {
    let skipped = 0;
    const parts = patch.replace(/\r\n?/g, '\n').split(/^(?=diff --git )/m);
    const safe = parts.filter(part => {
        // 文件头含旧路径和新路径，重命名前后的名称都要检查。
        const header = part.split('\n', 1)[0];
        const sensitive = /\/(?:\.env(?:\.[^/]*)?|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials\.json|[^/]+\.(?:pem|p12|key))(?=["\s]|$)/i;
        if (sensitive.test(header) || /^(Binary files |GIT binary patch)/m.test(part)) {
            skipped++;
            return false;
        }
        return part.trim() !== '';
    }).join('');
    const cleaned = mask(safe);
    const notes: string[] = [];
    if (skipped) { notes.push('过滤 ' + skipped + ' 个敏感文件或二进制补丁'); }
    if (safe !== cleaned) { notes.push('已遮盖疑似凭据'); }
    if (shortened || cleaned.length > limit) { notes.push('差异过长，部分内容已省略'); }
    // 此处用字符数作为工程上限，和不同模型使用的 Token 数不等价。
    return { text: cleaned.slice(0, limit), notes };
}
