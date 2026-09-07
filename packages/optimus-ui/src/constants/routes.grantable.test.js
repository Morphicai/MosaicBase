/**
 * 授权界面的数据源:可授予的资源 + 每个资源解锁哪些页面 + 三档语义。
 *
 * 这是本期对使用者最直接的价值——以前勾的是菜单私有码,勾完不知道
 * 还差哪个接口码,配错了也没提示。
 */
import {
    getGrantableCodes,
    GRANT_LEVELS,
    grantLevelOf,
    codesForLevel,
} from './routes';
import { serviceOpsApi } from '../apis/serviceOps';
import { getMenusFromDocument } from '../apis/document';
import storage from '../shared/utils/storage';

jest.mock('../apis/serviceOps', () => ({ serviceOpsApi: { entries: jest.fn() } }));
jest.mock('../apis/document', () => ({ getMenusFromDocument: jest.fn() }));
jest.mock('../shared/utils/storage', () => ({ __esModule: true, default: jest.fn() }));

beforeEach(() => {
    jest.clearAllMocks();
    storage.mockReturnValue('fake-token');
    serviceOpsApi.entries.mockResolvedValue({ data: [] });
    getMenusFromDocument.mockResolvedValue({ success: true, data: [] });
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

// 旧实现直接读 SYSTEM_ROUTES 静态常量,子应用的码根本勾不到
test('包含动态子应用的资源,并标记出来', async () => {
    serviceOpsApi.entries.mockResolvedValue({
        data: [{ key: 'partner-admin', menuTitle: '合伙人管理', permCode: 'partner-service:partner:read', embedUrl: 'http://x' }],
    });
    const entry = find(await getGrantableCodes(), 'partner-service:partner');
    expect(entry).toMatchObject({ pages: ['合伙人管理'], dynamic: true });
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
    it.each([
        [GRANT_LEVELS.NONE, []],
        [GRANT_LEVELS.READ, ['platform:content:read']],
        [GRANT_LEVELS.FULL, ['platform:content:*']],
    ])('档位 %s 落码后再回填仍是同一档', (level, expected) => {
        const codes = codesForLevel('platform:content', level);
        expect(codes).toEqual(expected);
        expect(grantLevelOf(codes, 'platform:content')).toBe(level);
    });

    it('种子里的形态原样往返,不会被改写', () => {
        const seeded = ['platform:content:*', 'platform:order:*'];
        for (const r of ['platform:content', 'platform:order']) {
            expect(codesForLevel(r, grantLevelOf(seeded, r))).toEqual([`${r}:*`]);
        }
    });
});

// 没有页面的资源也必须能授权。少一条就意味着那个资源在界面上**根本配不出来**——
// `platform:permission`（配权限的能力本身）曾经就是这样，导致权限管理员这个角色
// 只能靠改库产生
test('无页面但必须可授权的资源在清单里', async () => {
    const entry = find(await getGrantableCodes(), 'platform:permission');
    expect(entry).toBeTruthy();
    expect(entry.pages).toEqual([]);
    expect(entry.note).toBeTruthy(); // 没有页面，得靠说明告诉配置的人这是什么
});
