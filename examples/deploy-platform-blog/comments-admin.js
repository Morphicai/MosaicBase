'use strict';
const $ = id => document.getElementById(id);
const localeText = {
  'zh-CN': {
    title:'博客评论', intro:'审核读者留言。批准后才会在文章下公开显示。', filter:'状态', pending:'待审核', approved:'已公开', hidden:'已隐藏',
    all:'全部', reload:'刷新', more:'更多评论', connecting:'正在连接 Mosaic…', empty:'当前没有评论。', ready:'已加载评论。',
    readonly:'当前账号仅可查看。', approve:'批准', hide:'隐藏', delete:'删除', confirm:'确认删除', cancel:'取消', reader:'读者',
    error:'操作失败，请刷新后重试。', denied:'当前身份没有这项权限。', stale:'评论已被其他人处理，请刷新后再试。',
  },
  'en-US': {
    title:'Blog comments', intro:'Review reader comments before they appear on the article.', filter:'Status', pending:'Pending', approved:'Public', hidden:'Hidden',
    all:'All', reload:'Refresh', more:'More comments', connecting:'Connecting to Mosaic…', empty:'No comments here.', ready:'Comments loaded.',
    readonly:'Your account has read-only access.', approve:'Approve', hide:'Hide', delete:'Delete', confirm:'Confirm deletion', cancel:'Cancel', reader:'Reader',
    error:'The operation failed. Refresh and try again.', denied:'Your identity does not have this permission.', stale:'This comment has changed. Refresh before trying again.',
  },
};
let context, items = [], canWrite = false, next = null, busy = false, loaded = false, failure, confirming;
const labels = () => localeText[context?.locale] ?? localeText['zh-CN'];
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
};
function actionButton(text, onClick, className) {
  const button = node('button', text, className);
  button.type = 'button';
  button.disabled = busy || !canWrite;
  button.onclick = onClick;
  return button;
}
function render() {
  const t = labels();
  document.documentElement.lang = context?.locale ?? 'zh-CN';
  document.documentElement.dataset.theme = context?.theme ?? 'light';
  for (const [id, text] of Object.entries({ title:t.title, intro:t.intro, 'filter-label':t.filter, reload:t.reload, more:t.more })) $(id).textContent = text;
  for (const option of $('filter').options) option.textContent = t[option.value];
  $('filter').disabled = $('reload').disabled = busy || !context;
  $('more').hidden = !next;
  $('more').disabled = busy;
  $('status').textContent = !context || !loaded ? t.connecting : (items.length ? t.ready : t.empty) + (canWrite ? '' : ' ' + t.readonly);
  $('error').hidden = !failure;
  $('error').textContent = failure ? t[failure] : '';
  $('items').replaceChildren(...items.map(row => {
    const card = node('article');
    const header = node('div',undefined,'item-header');
    header.append(node('h2',row.article_title),node('small',t[row.status]));
    const meta = node('small',(row.author_name || t.reader) + ' · ' + new Intl.DateTimeFormat(document.documentElement.lang,{ dateStyle:'medium',timeStyle:'short' }).format(row.created_at));
    card.append(header,meta,node('p',row.body,'body'));
    if (canWrite) {
      const buttons = node('div',undefined,'actions');
      if (confirming === row.id) {
        buttons.append(actionButton(t.confirm,()=>run(()=>moderate(row,'delete')),'danger'),
          actionButton(t.cancel,()=>{ confirming = null; render(); }));
      } else {
        if (row.status !== 'approved') buttons.append(actionButton(t.approve,()=>run(()=>moderate(row,'approve'))));
        if (row.status !== 'hidden') buttons.append(actionButton(t.hide,()=>run(()=>moderate(row,'hide'))));
        buttons.append(actionButton(t.delete,()=>{ confirming = row.id; render(); },'danger'));
      }
      card.append(buttons);
    }
    return card;
  }));
}
async function request(path, body) {
  const token = await OptimusAdminEmbed.requestToken();
  const response = await fetch(new URL(path, document.baseURI), {
    method: body ? 'POST' : 'GET', credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(15000),
    headers:{ Authorization:'Bearer ' + token, ...(body ? {'Content-Type':'application/json'} : {}) },
    ...(body ? { body:JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(response.status === 409 ? 'stale' : [401,403].includes(response.status) ? 'denied' : 'error');
  return response.json();
}
async function load(append = false) {
  const query = new URLSearchParams({status:$('filter').value});
  if (append && next) query.set('before',String(next));
  const result = await request('./api/comments?' + query.toString());
  items = append ? [...items,...result.items] : result.items;
  canWrite = result.canWrite === true;
  next = result.next;
  loaded = true;
}
async function moderate(row, action) {
  await request('./api/comments/' + row.id,{action,revision:row.revision});
  confirming = null;
  await load();
}
async function run(work) {
  if (busy) return;
  busy = true;
  failure = null;
  render();
  try { await work(); }
  catch (error) { failure = ['denied','stale'].includes(error.message) ? error.message : 'error'; }
  finally { busy = false; render(); }
}
$('filter').onchange = $('reload').onclick = () => run(() => { confirming = null; return load(); });
$('more').onclick = () => run(() => load(true));
render();
void (async () => {
  try {
    context = await OptimusAdminEmbed.init({baseOrigin:new URL(document.baseURI).origin,timeoutMs:15000});
    OptimusAdminEmbed.onContextChange(value => { context = {...context,...value}; render(); });
    await run(load);
  } catch { failure = 'error'; render(); }
})();
