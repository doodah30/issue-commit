// Webview 只管理界面，通过消息请扩展宿主读取 Git 或写入剪贴板。
const host = acquireVsCodeApi();
const $ = id => document.getElementById(id);
const send = (type, fields = {}) => host.postMessage({ type, ...fields });

let issues = [];
let busy = true;
let hasFiles = false;
let edited = false;
let lastSnapshot = '';
let pending = false;
let ai = false;
let sending = false;
let saving = false;
let dirty = false;
let settings = {};
let ticket = '';
let noticeTimer;
const labels = { A: '新增', M: '修改', D: '删除', R: '重命名', C: '复制', T: '类型变更', U: '冲突' };

function syncControls() {
    $('generate').disabled = busy || !hasFiles || saving;
    $('generate').textContent = pending ? '正在生成…' : $('draft').value.trim() ? '重新生成' : '生成提交信息';
    $('copy').disabled = !$('draft').value.trim();
    for (const id of ['issue', 'style', 'language', 'folders']) { $(id).disabled = busy || saving; }
    if (ai) {
        $('generate').textContent = sending ? '生成中…' : pending ? '读取中…' : '预览发送内容';
        $('generate').disabled ||= dirty || saving;
    }
    $('progress').hidden = !sending;
    $('draft').readOnly = pending || sending;
    $('refresh').disabled = busy || saving;
    for (const id of ['offline','online','extra','endpoint','model','timeout','configure','saveSettings']) {
        $(id).disabled = busy || saving;
    }
    $('enterKey').disabled = busy || saving || dirty || !settings.endpoint;
    $('clearKey').hidden = !settings.hasKey;
    $('clearKey').disabled = busy || saving || dirty;
    $('length').textContent = Array.from($('draft').value).length + ' 字';
}

function warn(message) {
    $('warning').hidden = !message || !$('draft').value;
    $('warning').textContent = message;
}

function preview(show) {
    $('preview').hidden = !show;
    $('toggle').textContent = show ? '收起 Diff' : '查看 Diff';
    $('toggle').setAttribute('aria-expanded', String(show));
}

function renderChanges(data) {
    const key = JSON.stringify([data.root, data.branch, data.files, data.patchId]);
    if (lastSnapshot && lastSnapshot !== key) { warn('暂存内容已变化，请核对现有草稿。'); }
    lastSnapshot = key;
    $('name').textContent = data.name;
    $('name').title = data.root;
    $('branch').textContent = data.branch;
    $('branchLine').hidden = $('changes').hidden = false;
    $('error').hidden = $('open').hidden = true;
    hasFiles = data.files.length > 0;
    $('count').textContent = data.files.length;
    $('toggle').hidden = !hasFiles;
    if (!hasFiles) { preview(false); }
    $('files').replaceChildren();
    if (!hasFiles) { $('files').textContent = '暂无暂存文件。请在源代码管理中点 + 暂存，再刷新。'; }
    for (const file of data.files) {
        const line = document.createElement('div');
        line.className = 'file';
        const tag = document.createElement('b');
        tag.textContent = file.status;
        tag.className = file.status;
        tag.title = labels[file.status] || file.status;
        const name = document.createElement('span');
        name.textContent = (file.before ? file.before + ' → ' : '') + file.path;
        line.append(tag, name);
        $('files').append(line);
    }
    $('limit').hidden = !data.notes.length;
    $('limit').textContent = data.notes.join('，');
    const fragment = document.createDocumentFragment();
    for (const text of data.patch.split('\n')) {
        const span = document.createElement('span');
        span.textContent = text + '\n';
        if (text.startsWith('+')) { span.className = 'A'; }
        if (text.startsWith('-')) { span.className = 'D'; }
        if (/^(@@|diff )/.test(text)) { span.className = 'M'; }
        fragment.append(span);
    }
    $('diff').replaceChildren(fragment);
    if (data.draft !== undefined) {
        $('draft').value = data.draft;
        $('origin').textContent = '本地规则 · 未调用模型';
        edited = false;
        warn('');
        $('draft').scrollIntoView({ block: 'nearest' });
    }
}

function generate() {
    if (!hasFiles || busy) { return; }
    dismiss();
    pending = busy = true;
    syncControls();
    send(ai ? 'prepareAI' : 'generate', {
        extra: $('extra').value,
        language: $('language').value, style: $('style').value, issue: Number($('issue').value)
    });
}

// 预览和发送是两次独立操作。变更选项时作废旧预览。
function dismiss() {
    if (ticket) { send('discard'); }
    ticket = '';
    $('review').hidden = true;
    $('confirm').hidden = true;
    $('payload').textContent = '';
    $('aiError').hidden = true;
}

function chooseMode(useAI) {
    dismiss();
    ai = useAI;
    $('offline').setAttribute('aria-pressed', String(!ai));
    $('online').setAttribute('aria-pressed', String(ai));
    $('ai').hidden = $('configure').hidden = $('extraBox').hidden = !ai;
    $('hint').textContent = ai ? '预览不联网，确认后才会发送代码。' : '依据文件状态与示例标题生成，未调用 AI';
    $('confirm').hidden = true;
    $('issue').onchange();
    syncControls();
}

function updateConfig(action) {
    dismiss();
    saving = true;
    syncControls();
    send(action, { endpoint: $('endpoint').value, model: $('model').value, timeout: Number($('timeout').value) });
}
$('online').onclick = () => chooseMode(true);
$('offline').onclick = () => chooseMode(false);
$('configure').onclick = () => { $('config').hidden = !$('config').hidden; };
for (const id of ['saveSettings', 'enterKey', 'clearKey']) {
    $(id).onclick = () => updateConfig(id);
}
for (const id of ['endpoint','model','timeout']) {
    $(id).oninput = () => {
        dirty = true;
        dismiss();
        $('configInfo').textContent = '设置已修改，请先保存。';
        syncControls();
    };
}
$('dismiss').onclick = dismiss;
$('stopAI').onclick = () => send('stopAI');
$('extra').oninput = dismiss;

function submitReview() {
    if (!ticket || sending || !ai) { return; }
    $('confirm').hidden = $('review').hidden = true;
    pending = busy = sending = true;
    syncControls();
    send('sendAI', { ticket });
    ticket = '';
}

function showReview(data) {
    ticket = data.ticket;
    $('review').hidden = false;
    $('destination').textContent = data.endpoint ? data.request.model + ' · ' + data.endpoint : '未配置服务 · 仅本地预览';
    $('processing').textContent = data.notes.join('，');
    $('payload').textContent = data.request.messages.map(m => m.role + '\n' + m.content).join('\n\n');
    const canSend = data.endpoint && data.endpoint === settings.endpoint && data.request.model === settings.model &&
        (settings.hasKey || settings.local);
    $('sendAI').disabled = !canSend;
    $('reviewTip').textContent = canSend ? '请核对脱敏结果和地址。发送可能产生费用，取消不能撤回已发出的请求。'
        : '请保存服务地址和模型 ID，外部服务还需设置 API Key。完成后重新预览。';
    $('review').scrollIntoView({ block: 'start' });
}

$('issue').onchange = () => {
    const item = issues.find(x => x.id === Number($('issue').value));
    $('description').textContent = item?.body || (ai ? '仅使用代码差异，不提供 Issue 背景。' : '跳过关联时，只生成文件变更摘要。');
};
for (const id of ['issue', 'language', 'style']) {
    $(id).addEventListener('change', () => {
        dismiss();
        warn('选项已变化，请核对或重新生成。');
    });
}
$('folders').onchange = () => {
    warn('已切换工作区，现有草稿仍属于之前的仓库。');
    send('choose', { folder: $('folders').value });
};
$('refresh').onclick = () => send('refresh');
$('open').onclick = () => send('openFolder');
$('toggle').onclick = () => preview($('preview').hidden);
$('copy').onclick = () => send('copy', { text: $('draft').value });
$('draft').oninput = () => {
    edited = true;
    if (!$('draft').value) { $('origin').textContent = ''; warn(''); }
    $('confirm').hidden = true;
    $('notice').textContent = '';
    syncControls();
};
function confirmOverwrite() {
    if (edited && $('draft').value.trim()) {
        $('replace').textContent = ai ? '发送并替换' : '确认替换';
        $('confirm').hidden = false;
        $('cancel').focus();
    } else { ai ? submitReview() : generate(); }
}
$('generate').onclick = () => ai ? generate() : confirmOverwrite();
$('sendAI').onclick = confirmOverwrite;
$('cancel').onclick = () => { $('confirm').hidden = true; };
$('replace').onclick = () => ai ? submitReview() : generate();

window.addEventListener('message', ({ data }) => {
    switch (data.type) {
        case 'config':
            settings = data.settings;
            dirty = saving = false;
            $('endpoint').value = settings.endpoint;
            $('model').value = settings.model;
            $('timeout').value = settings.timeout;
            $('configInfo').textContent = data.text;
            $('status').textContent = settings.model
                ? settings.model + ' · ' + (settings.hasKey ? '已配置密钥' : settings.local ? '本机服务 · 无密钥' : '待设置密钥')
                : '可先预览提示词，预览无需密钥。';
            $('config').hidden = !!(settings.hasKey || settings.local);
            break;
        case 'configError':
            saving = false;
            $('configInfo').textContent = data.text;
            $('config').hidden = false;
            break;
        case 'review':
            showReview(data);
            break;
        case 'aiError':
        case 'aiResult':
            sending = pending = busy = false;
            $('payload').textContent = '';
            if (data.type === 'aiError') {
                $('aiError').hidden = false;
                $('aiError').textContent = data.text;
            } else {
                $('draft').value = data.draft;
                $('origin').textContent = data.model === 'demo-echo' ? '模拟接口 · 固定示例，非模型生成' : '模型接口 · ' + data.model;
                edited = false;
                warn('');
                $('draft').scrollIntoView({ block: 'nearest' });
            }
            break;
        case 'issues':
            issues = data.issues;
            for (const issue of issues) {
                $('issue').add(new Option('#' + issue.id + '  ' + issue.title, issue.id));
            }
            $('issue').onchange();
            break;
        case 'loading':
            dismiss();
            sending = false;
            busy = true;
            $('confirm').hidden = true;
            $('folders').hidden = data.folders.length < 2;
            $('folders').replaceChildren(...data.folders.map(f => new Option(f.name, f.path)));
            $('folders').value = data.folder || '';
            break;
        case 'snapshot':
            pending = busy = false;
            renderChanges(data);
            break;
        case 'error':
            pending = busy = hasFiles = false;
            $('branchLine').hidden = $('changes').hidden = true;
            $('name').textContent = '未读取到仓库';
            $('name').title = '';
            $('open').hidden = $('error').hidden = false;
            $('error').textContent = data.text;
            warn('暂存区无法读取，已保留现有草稿。');
            break;
        case 'notice':
            clearTimeout(noticeTimer);
            $('notice').textContent = data.text;
            noticeTimer = setTimeout(() => { $('notice').textContent = ''; }, 3000);
            break;
    }
    syncControls();
});
send('ready');
