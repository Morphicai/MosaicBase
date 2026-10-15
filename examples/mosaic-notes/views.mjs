const escape = (value) =>
    String(value ?? "").replace(
        /[&<>"']/g,
        (char) =>
            ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;",
            }[char]),
    );
const style = `*{box-sizing:border-box}body{margin:0;font:15px/1.6 system-ui,sans-serif;color:#18181b;background:#fafafa}body.dark{color:#fafafa;background:#101010}main{max-width:900px;margin:0 auto;padding:32px 20px}h1{font-size:28px;line-height:1.25;margin:12px 0 24px}h2{font-size:20px;margin:0 0 8px}nav,.actions{display:flex;flex-wrap:wrap;gap:12px;align-items:center}a{color:inherit}article,form{background:#fff;border:1px solid #e4e4e7;border-radius:12px;padding:24px;margin:20px 0}body.dark article,body.dark form{background:#171717;border-color:#303030}p{overflow-wrap:anywhere}article p{white-space:pre-wrap}input:not([type=checkbox]),textarea{font:inherit;display:block;width:100%;border:1px solid #d4d4d8;border-radius:6px;padding:8px 12px;color:inherit;background:transparent}textarea{min-height:120px;resize:vertical}label{display:block;margin:12px 0 6px;font-size:14px}button{font:inherit;border:1px solid #d4d4d8;border-radius:6px;padding:7px 12px;background:#fff;color:#18181b;cursor:pointer}button:disabled{opacity:.5;cursor:default}button[type=submit]{background:#18181b;color:white}body.dark button{background:#242424;color:white;border-color:#444}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid #8172ee;outline-offset:2px}[role=alert]{color:#b91c1c}body.dark [role=alert]{color:#fca5a5}.muted{color:#71717a;font-size:14px}.record-head{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px}`;
const head = (locale, title) =>
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(
        title,
    )}</title><style>${style}</style></head>`;
export function renderPublic({ locale, scope, rows, site, labels }) {
    const zh = locale === "zh-CN";
    const title = labels.heading || (zh ? "应用笔记" : "Application notes");
    return `${head(locale, title)}<body><main><nav><a href="/">${escape(
        site?.name || "Mosaic Base",
    )}</a><a href="/${scope}?locale=en-US">English</a><a href="/${scope}?locale=zh-CN">中文</a><a href="/docs">${
        zh ? "文档" : "Documentation"
    }</a></nav><h1>${escape(title)}</h1>${
        !site
            ? `<p role="alert">${
                  zh
                      ? "平台配置暂不可用，正在展示应用内容。"
                      : "Platform settings are unavailable. Application content remains accessible."
              }</p>`
            : ""
    }<p class="muted">${
        zh
            ? "内容由独立应用存储，通过基座入口发布。"
            : "Stored by an independent application and published through Mosaic Base."
    }</p>${
        rows.length
            ? rows
                  .map(
                      (row) =>
                          `<article data-note-id="${row.id}"><h2>${escape(
                              row.title,
                          )}</h2><p>${escape(row.body)}</p></article>`,
                  )
                  .join("")
            : `<p>${zh ? "尚无已发布笔记。" : "No published notes yet."}</p>`
    }</main></body></html>`;
}
export function renderAdmin() {
    return `${head(
        "en-US",
        "Notes administration",
    )}<body><main><h1 id="heading">Notes</h1><p id="context" class="muted"></p><p id="status" role="status">Connecting…</p><p id="error" role="alert" hidden></p><form id="editor"><label for="title" id="title-label">Title</label><input id="title" maxlength="160" required><label for="body" id="body-label">Body</label><textarea id="body" maxlength="50000"></textarea><label><input id="published" type="checkbox"><span id="published-label">Published</span></label><div class="actions"><button type="submit" id="save">Save note</button><button type="button" id="cancel">New note</button><button type="button" id="reload">Reload</button></div></form><section id="records" aria-label="Notes"></section></main><script src="./admin-embed.js"></script><script>
(async()=>{
let context,editing=null,busy=false,canWrite=false,rows=[],failure=null;const $=id=>document.getElementById(id);
const text=()=>context?.locale==='zh-CN'?{heading:'笔记管理',title:'标题',body:'正文',published:'已发布',draft:'草稿',save:'保存笔记',cancel:'新建笔记',reload:'重新读取',edit:'编辑',remove:'删除',confirm:'确认删除',connected:'已连接',failed:'操作失败，请重试。',denied:'没有此操作的权限。'}:{heading:'Notes',title:'Title',body:'Body',published:'Published',draft:'Draft',save:'Save note',cancel:'New note',reload:'Reload',edit:'Edit',remove:'Delete',confirm:'Confirm delete',connected:'Connected',failed:'Operation failed. Try again.',denied:'Permission denied.'};
const clear=()=>{editing=null;$('editor').reset();};
function render(){const t=text();document.body.classList.toggle('dark',context?.theme==='dark');document.documentElement.lang=context?.locale||'en-US';$('context').textContent=context?context.user.account+' · '+context.locale:'';for(const [id,key]of Object.entries({'heading':'heading','title-label':'title','body-label':'body','published-label':'published','save':'save','cancel':'cancel','reload':'reload'}))$(id).textContent=t[key];$('status').textContent=context?t.connected:'Connecting…';$('error').hidden=!failure;$('error').textContent=failure?t[failure]:'';for(const el of $('editor').elements)el.disabled=busy||!context||(el.id!=='reload'&&!canWrite);$('records').replaceChildren(...rows.map(row=>{const article=document.createElement('article');article.dataset.noteId=row.id;const header=document.createElement('div');header.className='record-head';const title=document.createElement('h2');title.textContent=row.title;const badge=document.createElement('span');badge.textContent=row.published?t.published:t.draft;header.append(title,badge);const body=document.createElement('p');body.textContent=row.body;const actions=document.createElement('div');actions.className='actions';const edit=document.createElement('button');edit.textContent=t.edit;edit.disabled=busy||!canWrite;edit.onclick=()=>{editing=row.id;$('title').value=row.title;$('body').value=row.body;$('published').checked=row.published;$('title').focus();};const remove=document.createElement('button');remove.textContent=t.remove;remove.disabled=busy||!canWrite;let armed=false;remove.onclick=()=>{if(!armed){armed=true;remove.textContent=t.confirm;return;}void run(async()=>{await request('./api/notes/'+row.id,'DELETE');if(editing===row.id)clear();await load();});};actions.append(edit,remove);article.append(header,body,actions);return article;}));}
async function request(path,method='GET',body){const response=await fetch(path,{method,credentials:'omit',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+context.token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});if(!response.ok)throw Error(response.status===403?'denied':'failed');return response.json();}
async function load(){const result=await request('./api/notes');rows=result.items;canWrite=result.canWrite===true;}
async function run(action){if(busy)return;busy=true;failure=null;render();try{await action();}catch(error){failure=error.message==='denied'?'denied':'failed';}finally{busy=false;render();}}
$('editor').onsubmit=e=>{e.preventDefault();void run(async()=>{await request('./api/notes'+(editing?'/'+editing:''),editing?'PUT':'POST',{title:$('title').value,body:$('body').value,published:$('published').checked});clear();await load();});};$('cancel').onclick=()=>{clear();failure=null;render();};$('reload').onclick=()=>void run(load);
render();try{context=await OptimusAdminEmbed.init({baseOrigin:new URL(document.baseURI).origin,timeoutMs:10000});OptimusAdminEmbed.onTokenRefresh(token=>{context.token=token;});OptimusAdminEmbed.onContextChange(value=>{context={...context,...value};render();});await run(load);}catch{failure='failed';render();}
})();
</script></body></html>`;
}
