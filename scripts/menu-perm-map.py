"""算出每个后台菜单叶子实际依赖哪些后端权限码。

    python3 scripts/menu-perm-map.py           # 表格
    python3 scripts/menu-perm-map.py --json    # 机器可读

追踪链路：routes.js 的 COMPONENT_MAP → 页面文件 → 递归解析相对 import,
收集 src/services/* 与 src/apis/* 模块 → MOD 查 URL 前缀 → CTRL 查控制器 @Perm。

存在的意义：菜单可见性和接口放行是两套独立的字符串,没有任何机制把它们关联起来。
这个脚本把关联算出来,好让"角色持有接口码却进不去页面"这类缺陷可被发现——
2026-09 就是这么查出管理员角色有 9 个页面路由压根不注册的。

**两处需要人工维护,加新控制器/新 api 模块时必须同步**：
  MOD  —— src/services/* 与 src/apis/* 模块名 → 它打的 URL 前缀
  CTRL —— URL 前缀 → 控制器类级 @Perm 码

**已知局限：不区分加载期与交互期调用。** 脚本只看 import,不看调用点。
一个页面在按钮回调里调的接口,和它挂载时就调的接口,这里一视同仁——
但两者的权限含义完全不同(前者缺了少个功能,后者缺了整页空白),
所以结果必须人工过一遍才能填进菜单的 requires。

**陷阱：模块名不代表控制器归属。** apis/user.js 是登录模块(/login、
/changePassword),不是用户管理模块;changePassword 挂在无 @Perm 的
@Controller() 上,登录即可用。照名字猜会把"个人中心"误判成需要 PermUsers。
"""
import re, pathlib, json, sys
root = pathlib.Path("packages/optimus-ui/src").resolve()
rj = (root/"constants/routes.js").read_text()
cmap = dict(re.findall(r"(\w+):\s*React\.lazy\(\(\)\s*=>\s*\n?\s*import\(['\"]([^'\"]+)['\"]\)", rj))

b = rj[rj.index("export const SYSTEM_ROUTES"):rj.index("export async function")]
nodes, cur = [], None
for m in re.finditer(r"^\s*(id|code|name|path|hidden|public|component):\s*(.+?),?\s*$", b, re.M):
    if m.group(1) == "id":
        if cur: nodes.append(cur)
        cur = {}
    if cur is None: continue
    # 先剥行尾注释再剥引号——`public: true, // 说明` 直接 strip 会留下整串注释,
    # 于是 public 判不出来(help_center/setup_page 都是这个写法)
    val = re.sub(r"\s*//.*$", "", m.group(2)).strip().rstrip(",").strip("'\"")
    cur[m.group(1)] = val
if cur: nodes.append(cur)
leaves = [n for n in nodes if "path" in n and "code" in n]

MOD = {
 "ActivityService":["biz/activity"],"AdminPartnerService":["biz/partner"],"AppointmentService":["biz/appointment"],
 "ArticleService":["article"],"BackupService":["backups"],"CategoryService":["category"],
 "DictionaryService":["system/dictionary"],"DocumentService":["document"],"ExternalTaskService":["admin/external-task"],
 "FileService":["files"],"MenuService":["menu"],"OperationLogService":["operation-log"],
 "OrderService":["admin/order"],"PartnerService":["biz/partner"],"ProductService":["admin/game"],
 "RewardClaimRecordService":["biz/reward-claim-record"],"RoleService":["role","user"],
 "ShortLinkService":["system/short-link"],"UserService":["user"],"VersionService":["article"],
 "ai":["ai/assist"],"article":["article"],"category":["category"],"contact":["m/contact"],
 "dataCollection":["system/dictionary"],"document":["document"],"file":["oss"],"form":["form"],
 "i18n":["system/i18n"],"operationLog":["operation-log"],"permission":["perm"],
 "serviceOps":["system/services"],"setup":["setup"],"user":["user"],"version":["article"],
}
CTRL = {"system/dictionary":"DataCollections","system/short-link":"ContentShortLink","system/i18n":"I18nManagement",
 "system/services":"ServiceOps","biz/reward-claim-record":"RewardClaimRecord","biz/appointment":"Appointment",
 "biz/activity":"ActivityCenter","biz/partner":"PartnerManagement","admin/order":"OrderManagement",
 "admin/external-task":"ExternalTaskReview","admin/game":"ProductManagement","operation-log":"OperationLog",
 "m/contact":"ConfigCenter","category":"ContentManagement","document":"DocumentManagement",
 "article":"ContentManagement","backups":"DatabaseBackup","files":"Files","oss":"Files","form":"FormManagement",
 "role":"PermRoles","perm":"PermissionManagement","user":"PermUsers","ai/assist":"ContentManagement",
 "setup":"(匿名)","menu":"(匿名)"}

def resolve(p, rel):
    base = (rel/p).resolve()
    return next((c for c in [base.with_suffix(".jsx"),base.with_suffix(".js"),base/"index.jsx",base/"index.js"] if c.exists()), None)

def mods(f, depth=0, seen=None):
    if f is None or depth > 4: return set()
    seen = seen if seen is not None else set()
    if f in seen: return set()
    seen.add(f)
    out = set()
    for imp in re.findall(r"from\s+['\"](\.[^'\"]+)['\"]", f.read_text(errors="ignore")):
        nxt = resolve(imp, f.parent)
        if not nxt: continue
        s = str(nxt)
        if "/src/services/" in s or "/src/apis/" in s: out.add(nxt.stem)
        elif "/src/pages/" in s or "/src/components/" in s: out |= mods(nxt, depth+1, seen)
    return out

rows = []
for n in leaves:
    comp = n.get("component") or n["code"]
    f = resolve(cmap[comp], root/"constants") if comp in cmap else None
    pres = {p for m in mods(f) for p in MOD.get(m, [])}
    need = sorted({CTRL[p] for p in pres if p in CTRL} - {"(匿名)"})
    rows.append({"code": n["code"], "name": n.get("name","?"), "comp": comp, "resolved": bool(f),
                 "flag": "public" if n.get("public")=="true" else ("hidden" if n.get("hidden")=="true" else ""),
                 "needs": need})
if "--json" in sys.argv:
    print(json.dumps(rows, ensure_ascii=False, indent=1)); sys.exit()
print(f"{'菜单码':<26}{'名称':<14}{'标记':<8}{'依赖的接口码'}")
print("─"*92)
for r in rows:
    note = "" if r["resolved"] else "  ⚠组件未解析"
    print(f"{r['code']:<26}{r['name']:<14}{r['flag']:<8}{','.join(r['needs']) or '(无)'}{note}")
