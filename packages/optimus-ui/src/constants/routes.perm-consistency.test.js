/**
 * 角色配置 × 菜单可达性的一致性断言。
 *
 * 断言一句话：**角色持有某页面 `requires` 里的任一码，那个页面就必须看得见。**
 *
 * 为什么需要它：菜单可见性走菜单码（`getReactRoutes`/`filterMenus` 读 `route.code`），
 * 接口放行走接口码（后端 `@Perm`）。两套字符串没有任何关联机制，靠人肉同步。
 * 已经因此产生过真实缺陷——「管理员」角色持有 `ContentManagement`，却进不去
 * 分类管理/全部文章/创建文章/编辑文章等 9 个页面（路由压根不注册）。
 * 长期没被撞到，只因唯一的真实账号是 `type=0` 超管，走 `['*']` 绕过了整条判定。
 *
 * 这条断言**对着种子 SQL 跑**，所以它管的是真实配置而不是测试里编的数据。
 *
 * 反向断言（不持有 → 必须看不见）同样重要：只改可见性、不改判据的"修复"
 * 会让正向断言变绿而把门敞开，反向那条会拦住。
 */
import { getMenuTree, getReactRoutes, canAccessRoute, SYSTEM_ROUTES } from './routes';
import { matches } from '@optimus/permission';
import { serviceOpsApi } from '../apis/serviceOps';
import { getMenusFromDocument } from '../apis/document';
import storage from '../shared/utils/storage';

const { loadSeedRoles, ROLE_NAMES } = require('./__fixtures__/seedRoles');
const { loadBackendCodes, loadRegistryCodes } = require('./__fixtures__/backendCodes');

jest.mock('../apis/serviceOps', () => ({ serviceOpsApi: { entries: jest.fn() } }));
jest.mock('../apis/document', () => ({ getMenusFromDocument: jest.fn() }));
jest.mock('../shared/utils/storage', () => ({ __esModule: true, default: jest.fn() }));

beforeEach(() => {
    jest.clearAllMocks();
    storage.mockReturnValue('fake-token');
    // 动态菜单不参与本断言——它的可见性由服务目录决定，是另一套机制
    serviceOpsApi.entries.mockResolvedValue({ data: [] });
    getMenusFromDocument.mockResolvedValue({ success: true, data: [] });
});

/** 拍平静态菜单，只留声明了 requires 的叶子（public 的不参与——它们无条件可见） */
function requiringLeaves() {
    const out = [];
    const walk = (nodes) => {
        for (const n of nodes || []) {
            if (n.path && Array.isArray(n.requires) && n.requires.length && !n.public) {
                out.push(n);
            }
            walk(n.children);
        }
    };
    walk(SYSTEM_ROUTES);
    return out;
}

/** getMenuTree 结果里出现过的所有 id（含各层级） */
function visibleIds(tree) {
    const ids = new Set();
    const walk = (nodes) => {
        for (const n of nodes || []) {
            ids.add(n.id);
            walk(n.children);
        }
    };
    walk(tree);
    return ids;
}

const SEED_ROLES = loadSeedRoles();
const LEAVES = requiringLeaves();
const BACKEND_CODES = loadBackendCodes();
const REGISTRY_CODES = loadRegistryCodes();

describe('种子角色与菜单 requires 的一致性', () => {
    it('种子里解析出了预期的三个角色', () => {
        expect([...SEED_ROLES.keys()].sort()).toEqual([1, 2, 3]);
    });

    it('每个叶子的 requires 都指向后端真实存在的接口码', () => {
        const bogus = [];
        for (const leaf of LEAVES) {
            for (const code of leaf.requires) {
                if (!BACKEND_CODES.has(code)) bogus.push(`${leaf.id} → ${code}`);
            }
        }
        expect(bogus).toEqual([]);
    });

    // 下面两条都必须用 `matches` 而不是集合成员判断：角色持有的是**通配码**
    // （`platform:content:*`），后端声明的是**具体码**（`platform:content:read`）。
    // 拿 Set.has 去比，两边永远对不上，断言会全红或全绿——都是假的。
    const ALL_GRANTED = [...SEED_ROLES.values()].flatMap((s) => [...s]);

    // 曾经把 partner-service 的 PartnerDataManagement 当成孤儿码删掉——只 grep 了
    // optimus-api。它守着 POST /biz/partner/admin/cache/refresh,删了等于除超管外
    // 没人能刷新积分缓存。所以这里**扫全部包**,不写死清单。
    it('种子里授出去的码,都还覆盖着某个真实声明', () => {
        const known = [...BACKEND_CODES, ...LEAVES.flatMap((l) => l.requires), ...REGISTRY_CODES];
        const dead = ALL_GRANTED.filter((g) => !known.some((k) => matches(g, k))).sort();
        expect(dead).toEqual([]);
    });

    // 上面那条抓的是"授了一个没人用的死码"。而真正犯过的错是**反过来的**：
    // 把还活着的码从种子里删掉（PartnerDataManagement），结果那个接口除超管外
    // 谁都调不了——而且没有任何地方会报错。这条就是为那个方向准备的。
    it('每个后端声明的码都至少有一个角色覆盖,否则该接口除超管外无人可用', () => {
        const unreachable = [...BACKEND_CODES]
            .filter((c) => !ALL_GRANTED.some((g) => matches(g, c)))
            .sort();
        expect(unreachable).toEqual([]);
    });

    // 三段码的全部理由就是这一条。迁移前一个码 = 一个模块的全部操作:
    // 给了 `ContentManagement` 就等于给了增删改查,想要"能看不能改"只能改代码。
    // 「只读运营」「外包审核员」这类角色**在旧模型里根本表达不出来**。
    //
    // 断言里先钉住 write 码确实存在——否则"只读角色拿不到写权限"会因为
    // 压根没有写权限而空转变绿,那是最难发现的一种假绿。
    it('只读角色是可表达的：拿 :read 拿不到同资源的 :write', () => {
        const readOnly = ['platform:content:read'];
        const contentCodes = [...BACKEND_CODES].filter((c) => c.startsWith('platform:content:')).sort();

        expect(contentCodes).toContain('platform:content:write');
        expect(contentCodes.filter((c) => readOnly.some((g) => matches(g, c)))).toEqual([
            'platform:content:read',
        ]);
    });

    it('只读角色照样看得见内容管理的菜单——只读不等于看不见', async () => {
        const seen = visibleIds(await getMenuTree(['platform:content:read']));
        expect(seen.has('all_articles')).toBe(true);
        expect(seen.has('category_management')).toBe(true);
        // 但别的模块一个都不能露出来
        expect(seen.has('order_management')).toBe(false);
    });

    // 「普通用户」在工作台与个人中心改成 public 之后就是零码角色。
    // 光有反向断言不够——把所有页面都藏掉也能让它通过,得正面钉一条。
    it('零码角色仍看得见 public 页面', async () => {
        const seen = visibleIds(await getMenuTree([]));
        expect(seen.has('dashboard')).toBe(true);
        expect(seen.has('help_center')).toBe(true);
        // 但一个需要授权的页面都不能有
        expect(LEAVES.filter((l) => seen.has(l.id)).map((l) => l.id)).toEqual([]);
    });

    describe.each([...SEED_ROLES.keys()].sort())('角色 %s', (roleId) => {
        const codes = [...SEED_ROLES.get(roleId)];
        const name = ROLE_NAMES[roleId] || String(roleId);

        // 同样必须用 `matches`：角色持有 `platform:content:*`，页面要 `platform:content:read`
        const holds = (l) => l.requires.some((c) => codes.some((g) => matches(g, c)));
        const label = (l) => `${l.name}(${l.id}) 需 ${l.requires.join('/')}`;

        // 页面能不能进,看的是路由;菜单里出不出现是另一回事——
        // 下钻页(displayNone)本来就不进菜单,但必须进得去
        it(`${name}：持有 requires 里任一码的页面,路由必须可达`, () => {
            const reachable = new Set(
                getReactRoutes().filter((r) => canAccessRoute(codes, r)).map((r) => r.id),
            );
            expect(LEAVES.filter(holds).filter((l) => !reachable.has(l.id)).map(label)).toEqual([]);
        });

        it(`${name}：不持有任何 requires 码的页面,路由必须不可达`, () => {
            const reachable = new Set(
                getReactRoutes().filter((r) => canAccessRoute(codes, r)).map((r) => r.id),
            );
            expect(LEAVES.filter((l) => !holds(l)).filter((l) => reachable.has(l.id)).map(label)).toEqual([]);
        });

        it(`${name}：持有码且非下钻页的,必须出现在菜单里`, async () => {
            const seen = visibleIds(await getMenuTree(codes));
            const inMenu = LEAVES.filter((l) => !l.displayNone && !l.hidden);
            expect(inMenu.filter(holds).filter((l) => !seen.has(l.id)).map(label)).toEqual([]);
        });

        it(`${name}：不持有码的,不得出现在菜单里`, async () => {
            const seen = visibleIds(await getMenuTree(codes));
            expect(LEAVES.filter((l) => !holds(l)).filter((l) => seen.has(l.id)).map(label)).toEqual([]);
        });
    });
});
