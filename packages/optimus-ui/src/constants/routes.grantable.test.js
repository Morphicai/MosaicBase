/**
 * 授权界面的数据源:可授予的接口码 + 每个码解锁哪些页面。
 *
 * 这是本期对使用者最直接的价值——以前勾的是菜单私有码,勾完不知道
 * 还差哪个接口码,配错了也没提示。
 */
import { getGrantableCodes } from './routes';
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

const find = (list, code) => list.find((e) => e.code === code);

test('一个码列出它解锁的全部页面', async () => {
    const list = await getGrantableCodes();
    expect(find(list, 'platform:content:read').pages).toEqual(
        ['分类管理', '全部文章', '新闻管理', '活动管理', '创建文章', '编辑文章'],
    );
    expect(find(list, 'platform:dictionary:read').pages).toEqual(['数据集合', '字典管理', '字典数据管理']);
});

test('下钻页也算进去——它们进不了菜单,但确实由这个码解锁', async () => {
    const list = await getGrantableCodes();
    expect(find(list, 'platform:document:read').pages).toContain('文档编辑');
});

test('码是去重且排序的', async () => {
    const codes = (await getGrantableCodes()).map((e) => e.code);
    expect(codes).toEqual([...new Set(codes)]);
    expect(codes).toEqual([...codes].sort((a, b) => a.localeCompare(b)));
});

// 旧实现直接读 SYSTEM_ROUTES 静态常量,子应用的码根本勾不到
test('包含动态子应用的码,并标记出来', async () => {
    serviceOpsApi.entries.mockResolvedValue({
        data: [{ key: 'partner-admin', menuTitle: '合伙人管理', permCode: 'partner-service:partner:read', embedUrl: 'http://x' }],
    });
    const entry = find(await getGrantableCodes(), 'partner-service:partner:read');
    expect(entry).toMatchObject({ pages: ['合伙人管理'], dynamic: true });
});

test('目录接口挂掉时静态码照常列出', async () => {
    serviceOpsApi.entries.mockRejectedValue(new Error('boom'));
    const list = await getGrantableCodes();
    expect(find(list, 'platform:content:read')).toBeDefined();
    expect(list.every((e) => !e.dynamic)).toBe(true);
});

// 容器节点没有 path,不该被当成"能进的页面"
test('只有真页面进 pages,容器不进', async () => {
    const list = await getGrantableCodes();
    expect(find(list, 'platform:contact:read').pages).toEqual([]);
});
