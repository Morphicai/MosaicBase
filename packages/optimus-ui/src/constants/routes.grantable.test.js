/**
 * 授权界面的数据源:可授予的资源 + 用途 + 每个资源解锁哪些页面 + 三档语义。
 *
 * 这是本期对使用者最直接的价值——以前勾的是菜单私有码,勾完不知道
 * 还差哪个接口码,配错了也没提示。
 *
 * `subapp-manifest-registration` 9.2:资源清单改由后端汇总接口
 * (`getGrantableCatalog`,平台目录 + 各子应用 manifest)给出,不再单纯从
 * 这个文件里的静态菜单树推导——`pages` 仍是前端反查得出的,因为"这个资源
 * 解锁哪些当前管理端页面"是纯 UI 概念,后端不该知道也不需要知道。
 */
import {
    getGrantableCodes,
    GRANT_LEVELS,
    grantLevelOf,
    codesForLevel,
} from './routes';
import { serviceOpsApi } from '../apis/serviceOps';
import { getMenusFromDocument } from '../apis/document';
import { getGrantableCatalog } from '../apis/permission';
import storage from '../shared/utils/storage';

jest.mock('../apis/serviceOps', () => ({ serviceOpsApi: { entries: jest.fn() } }));
jest.mock('../apis/document', () => ({ getMenusFromDocument: jest.fn() }));
jest.mock('../apis/permission', () => ({ getGrantableCatalog: jest.fn() }));
jest.mock('../shared/utils/storage', () => ({ __esModule: true, default: jest.fn() }));

beforeEach(() => {
    jest.clearAllMocks();
    storage.mockReturnValue('fake-token');
    serviceOpsApi.entries.mockResolvedValue({ data: [] });
    getMenusFromDocument.mockResolvedValue({ success: true, data: [] });
    // 默认空目录:菜单树反查仍然工作(见下),只是没有后端补充的 purpose/dynamic。
    // 这就是"目录接口挂掉"那条要验的降级路径,当成默认值而不是特例更贴近真实——
    // 大多数断言关心的是 pages/去重/排序,跟目录内容无关
    getGrantableCatalog.mockResolvedValue([]);
});

const find = (list, resource) => list.find((e) => e.resource === resource);

test('一个资源列出它解锁的全部页面', async () => {
    const list = await getGrantableCodes();
    expect(find(list, 'platform:content').pages).toEqual(
        ['分类管理', '全部文章', '新闻管理', '活动管理', '创建文章', '编辑文章'],
    );
    expect(find(list, 'platform:dictionary').pages).toEqual(['数据集合', '字典管理', '字典数据管理']);
});

test('下钻页也算进去——它们进不了菜单,但确实由这个资源解锁', async () => {
    const list = await getGrantableCodes();
    expect(find(list, 'platform:document').pages).toContain('文档编辑');
});

test('资源是去重且排序的', async () => {
    const rs = (await getGrantableCodes()).map((e) => e.resource);
    expect(rs).toEqual([...new Set(rs)]);
    expect(rs).toEqual([...rs].sort((a, b) => a.localeCompare(b)));
});

// 单位必须是**资源**(两段)。按码平铺的话,页面 requires 里只有 `:read`,
// 于是只能授只读;而角色实际持有 `platform:content:*`,在平铺清单里找不到,
// 会被整片当成孤儿——配置的人照着提示取消勾选就把写权限删光了。
test('单位是资源(两段),不是完整的三段码', async () => {
    const rs = (await getGrantableCodes()).map((e) => e.resource);
    expect(rs.every((r) => r.split(':').length === 2)).toBe(true);
});

// 旧实现直接读 SYSTEM_ROUTES 静态常量,子应用的码根本勾不到。
// 这里只覆盖"目录没这条,靠菜单兜底"的路径——目录有这条时的 dynamic
// 由下面"后端目录的 dynamic 是权威值"那条测
test('包含动态子应用的资源,并标记出来(目录没有该条时的兜底)', async () => {
    serviceOpsApi.entries.mockResolvedValue({
        data: [{ key: 'marketing-admin', menuTitle: '营销管理', permCode: 'marketing-service:marketing:read', embedUrl: 'http://x' }],
    });
    const entry = find(await getGrantableCodes(), 'marketing-service:marketing');
    expect(entry).toMatchObject({ pages: ['营销管理'], dynamic: true });
});

test('目录接口挂掉时静态资源照常列出', async () => {
    serviceOpsApi.entries.mockRejectedValue(new Error('boom'));
    const list = await getGrantableCodes();
    expect(find(list, 'platform:content')).toBeDefined();
    expect(list.every((e) => !e.dynamic)).toBe(true);
});

// 容器节点没有 path,不该被当成"能进的页面"
test('只有真页面进 pages,容器不进', async () => {
    const list = await getGrantableCodes();
    expect(find(list, 'platform:contact').pages).toEqual([]);
});

describe('三档语义', () => {
    it('已持有的码回填成正确的档位', () => {
        expect(grantLevelOf(['platform:content:*'], 'platform:content')).toBe(GRANT_LEVELS.FULL);
        expect(grantLevelOf(['platform:content:read'], 'platform:content')).toBe(GRANT_LEVELS.READ);
        expect(grantLevelOf(['platform:order:*'], 'platform:content')).toBe(GRANT_LEVELS.NONE);
        expect(grantLevelOf([], 'platform:content')).toBe(GRANT_LEVELS.NONE);
    });

    it('超管的 * 在任何资源上都是读写', () => {
        expect(grantLevelOf(['*'], 'platform:content')).toBe(GRANT_LEVELS.FULL);
    });

    it('命名空间通配也算读写', () => {
        expect(grantLevelOf(['platform:*'], 'platform:content')).toBe(GRANT_LEVELS.FULL);
    });

    // 真正的危险是**打开弹窗、什么都不改、点保存**:如果回填和落码这两步
    // 对不上,这个动作就会静默改掉角色的权限。所以必须逐档验证往返稳定。
    //
    // `permission-model-gaps` 缺口①落地后,FULL 展开成该资源**实际存在**的
    // 全部动作码,不再是笼统的 `ns:res:*`——`platform:content` 有 read/write
    // 两个动作,FULL 就是两个码。
    it.each([
        [GRANT_LEVELS.NONE, []],
        [GRANT_LEVELS.READ, ['platform:content:read']],
        [GRANT_LEVELS.FULL, ['platform:content:read', 'platform:content:write']],
    ])('档位 %s 落码后再回填仍是同一档', (level, expected) => {
        const codes = codesForLevel('platform:content', level, ['read', 'write']);
        expect(codes).toEqual(expected);
        expect(grantLevelOf(codes, 'platform:content')).toBe(level);
    });

    // FULL 的输出只由传入的 actions 决定,不认资源名——这是"新增一个动作后
    // 读写档落码随之变化"这条不变量的另一半:变化的触发点是 actions 数组
    // 本身改了(意味着后端目录/子应用 manifest 声明了新动作,下一次拉取
    // getGrantableCodes 才会带出新的 actions),而不是某处硬编码了资源名到
    // 动作的映射。**已存的授权记录不受影响**——`op_sys_role_menu` 只在
    // 管理员显式点保存时才被改写,新增动作本身不会触发任何重写,这一点无需
    // 专门测试:没有任何代码路径会在 actions 变化时自动回写存量数据
    it('同一个资源,FULL 展开的码只取决于传入的 actions,不是写死的', () => {
        expect(codesForLevel('vendor-service:app', GRANT_LEVELS.FULL, ['read'])).toEqual(['vendor-service:app:read']);
        expect(codesForLevel('vendor-service:app', GRANT_LEVELS.FULL, ['read', 'write'])).toEqual([
            'vendor-service:app:read',
            'vendor-service:app:write',
        ]);
    });

    // 只有 write、没有 read 的资源(如 platform:permission):"只读"产生不出
    // 任何码——不存在的能力没法被"只读"授予,这是诚实反映现实
    it('只有 write 动作的资源,"只读"档产生不出码', () => {
        expect(codesForLevel('platform:permission', GRANT_LEVELS.READ, ['write'])).toEqual([]);
        expect(codesForLevel('platform:permission', GRANT_LEVELS.FULL, ['write'])).toEqual(['platform:permission:write']);
    });

    // 只有 read、没有 write 的资源(如 platform:activity):"读写"退化成与
    // "只读"相同的码——这不是 bug,资源没有写动作,两档就该是同一件事。
    // 旧实现会存 `ns:res:*`,明天给它加一个动作,所有持 `:*` 的角色悄悄
    // 多一项没人批准的权限;新实现存的是"此刻实际存在的动作",不会这样
    it('只有 read 动作的资源,"读写"与"只读"是同一个码', () => {
        expect(codesForLevel('platform:activity', GRANT_LEVELS.FULL, ['read'])).toEqual(['platform:activity:read']);
        expect(codesForLevel('platform:activity', GRANT_LEVELS.READ, ['read'])).toEqual(['platform:activity:read']);
    });

    // 这条测的是本次改造**有意**引入的行为,不是"原样往返"——那是旧的、
    // 现在错误的不变量(旧版本这里断言 codesForLevel(r, grantLevelOf(seeded, r))
    // 等于 [`${r}:*`],即通配原样保留)。缺口①的全部目的就是让存量通配在
    // 下一次保存时被改写成具体动作码。
    //
    // 两个资源刻意选了不同形状:platform:content 读写都有,改写后档位原样
    // 往返;platform:order 只有 read,改写后 grantLevelOf 只能读出 READ——
    // 那不是往返失败,是准确:一个从未有过 write 动作的资源,"读写"曾经
    // 存下的 `:*` 本就是一个空头支票(没有 write 端点去对应它),改写成
    // 诚实的 `:read` 之后,回填显示"只读"才是这个角色实际拥有能力的真实反映。
    it('迁移前的通配形态在再次保存后被改写成具体动作码', () => {
        const seeded = ['platform:content:*', 'platform:order:*'];
        const contentLevel = grantLevelOf(seeded, 'platform:content');
        const orderLevel = grantLevelOf(seeded, 'platform:order');
        expect(contentLevel).toBe(GRANT_LEVELS.FULL);
        expect(orderLevel).toBe(GRANT_LEVELS.FULL);

        // platform:content 读写都有,platform:order 只有 read(见 platform-permissions 目录)
        const rewrittenContent = codesForLevel('platform:content', contentLevel, ['read', 'write']);
        const rewrittenOrder = codesForLevel('platform:order', orderLevel, ['read']);

        expect(rewrittenContent).toEqual(['platform:content:read', 'platform:content:write']);
        // order 只有 read,FULL 退化成 read——这正是上面"只有 read 动作的资源"
        // 那条规则,不是漏写
        expect(rewrittenOrder).toEqual(['platform:order:read']);

        // content 读写都有,档位原样往返;order 只有 read,改写后 grantLevelOf
        // 只能读出 READ——这不是往返失败,是诚实的:一个从未有过 write 动作的
        // 资源,"读写"和"只读"本就是同一件事,回填成"只读"才是准确的状态
        expect(grantLevelOf(rewrittenContent, 'platform:content')).toBe(GRANT_LEVELS.FULL);
        expect(grantLevelOf(rewrittenOrder, 'platform:order')).toBe(GRANT_LEVELS.READ);
    });
});

// 没有页面的资源也必须能授权。少一条就意味着那个资源在界面上**根本配不出来**——
// `platform:permission`(配权限的能力本身)与 `marketing-service:cache`(活动缓存
// 刷新,只有一个 POST 接口)都是这样。以前 `platform:permission` 靠前端手写一份
// `PAGELESS_RESOURCES` 硬编码兜底,权限管理员这个角色一度只能靠改库产生;
// `marketing-service:cache` 那种子应用资源连手写兜底都做不到,只能是「不认识的
// 孤儿码」——这正是 9.1/9.2 要修的缺口,验的是后端目录能补上完全没有菜单
// 引用过的资源,而不只是给已有菜单资源加一句说明
test('目录里没有任何菜单引用过的资源(子应用无页面接口)也进清单,带用途', async () => {
    getGrantableCatalog.mockResolvedValue([
        { resource: 'platform:permission', purpose: '给角色配置权限（无页面，只管接口）', actions: ['write'], dynamic: false },
        { resource: 'marketing-service:cache', purpose: '活动缓存刷新。无页面,只有一个 POST 接口', actions: ['write'], dynamic: true },
    ]);
    const list = await getGrantableCodes();

    const permission = find(list, 'platform:permission');
    expect(permission.pages).toEqual([]);
    expect(permission.purpose).toBeTruthy(); // 没有页面,得靠用途告诉配置的人这是什么
    expect(permission.dynamic).toBe(false);

    const cache = find(list, 'marketing-service:cache');
    expect(cache.pages).toEqual([]);
    expect(cache.purpose).toContain('活动缓存');
    expect(cache.dynamic).toBe(true);
});

// 后端按命名空间给出的 dynamic 是权威值,不该被"这条菜单是不是动态生成的"
// 这个旧判据覆盖——否则一个 platform 资源恰好挂在文档动态菜单下时会被误标成子应用
test('后端目录给出的 dynamic 不会被菜单侧的旧判据覆盖', async () => {
    getGrantableCatalog.mockResolvedValue([
        { resource: 'platform:contact', purpose: '联系方式', actions: ['read'], dynamic: false },
    ]);
    getMenusFromDocument.mockResolvedValue({
        success: true,
        data: { list: [{ id: 1, description: '某文档', showOnMenu: true }] },
    });
    // getDynamicDocumentMenus 生成的节点固定 requires: ['platform:contact:read']
    // 且 isDynamicMenu: true——旧判据会把它标成 dynamic,但目录说这是 platform 资源
    const entry = find(await getGrantableCodes(), 'platform:contact');
    expect(entry.dynamic).toBe(false);
});

test('目录条目自带 purpose,不需要菜单反查', async () => {
    getGrantableCatalog.mockResolvedValue([
        { resource: 'platform:content', purpose: '文章、分类、版本与 AI 写作辅助', actions: ['read', 'write'], dynamic: false },
    ]);
    const entry = find(await getGrantableCodes(), 'platform:content');
    expect(entry.purpose).toBe('文章、分类、版本与 AI 写作辅助');
    // purpose 与 pages 互不影响——两者都该在
    expect(entry.pages.length).toBeGreaterThan(0);
});
