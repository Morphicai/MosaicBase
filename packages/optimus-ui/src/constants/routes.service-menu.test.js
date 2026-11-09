/**
 * 服务目录动态菜单的映射与渲染过滤。
 *
 * 跑的是 routes.js 里真实的 getDynamicServiceMenus / getMenuTree，只把
 * 两个 API 与 storage 换成桩——`entries()` 的入参形状直接取自真实库的
 * listEmbedEntries() 输出（见 embed-submenu 变更的 4.1 验收）。
 */
import { getDynamicServiceMenus, getMenuTree, getFullMenuConfig, SYSTEM_ROUTES } from './routes';
import { serviceOpsApi } from '../apis/serviceOps';
import { getMenusFromDocument } from '../apis/document';
import storage from '../shared/utils/storage';

jest.mock('../apis/serviceOps', () => ({ serviceOpsApi: { entries: jest.fn() } }));
jest.mock('../apis/document', () => ({ getMenusFromDocument: jest.fn() }));
jest.mock('../shared/utils/storage', () => ({ __esModule: true, default: jest.fn() }));

/** 真实库里 marketing-group + 两个子条目的形状 */
const GROUPED_TREE = [
  {
    key: 'marketing-service',
    menuTitle: '营销服务',
    menuIcon: 'TeamOutlined',
    permCode: 'marketing-service:marketing:read',
    embedUrl: 'http://localhost:8084/admin/marketing/',
  },
  {
    key: 'marketing-group',
    menuTitle: '营销体系',
    menuIcon: 'TeamOutlined',
    children: [
      { key: 'marketing-admin', menuTitle: '营销管理', menuIcon: 'UserOutlined', embedUrl: 'http://x/?view=marketing', permCode: 'marketing-service:marketing:read' },
      { key: 'marketing-task', menuTitle: '营销任务', menuIcon: 'CheckSquareOutlined', embedUrl: 'http://x/?view=task', permCode: 'marketing-service:activity:read' },
    ],
  },
];

beforeEach(() => {
  jest.clearAllMocks();
  storage.mockReturnValue('fake-token');
  getMenusFromDocument.mockResolvedValue({ success: true, data: [] });
});

describe('getDynamicServiceMenus', () => {
  it('无分组条目仍是带 path 的顶层项、不带 children（向后兼容）', async () => {
    serviceOpsApi.entries.mockResolvedValue({ data: [GROUPED_TREE[0]] });
    const [item] = await getDynamicServiceMenus();
    expect(item).toMatchObject({
      id: 'svc_marketing-service',
      name: '营销服务',
      requires: ['marketing-service:marketing:read'],
      path: '/embed/marketing-service',
      parentId: null,
    });
    expect(item.children).toBeUndefined();
  });

  it('多个入口权限码使用 OR 语义', async () => {
    serviceOpsApi.entries.mockResolvedValue({ data: [{
      key: 'order-service', menuTitle: '订单管理', embedUrl: 'http://order',
      permCode: 'order-service:order:read',
      permCodes: ['order-service:order:read', 'order-service:product:read'],
    }] });
    const [item] = await getDynamicServiceMenus();
    expect(item.requires).toEqual(['order-service:order:read', 'order-service:product:read']);
  });

  it('分组条目映射成带 children 的父节点，子项 parentId 指向父', async () => {
    serviceOpsApi.entries.mockResolvedValue({ data: GROUPED_TREE });
    const menus = await getDynamicServiceMenus();
    const group = menus.find((m) => m.id === 'svc_marketing-group');
    expect(group.children.map((c) => c.id)).toEqual(['svc_marketing-admin', 'svc_marketing-task']);
    expect(group.children.map((c) => c.parentId)).toEqual(['svc_marketing-group', 'svc_marketing-group']);
    expect(group.children.map((c) => c.path)).toEqual(['/embed/marketing-admin', '/embed/marketing-task']);
  });

  // 纯分组节点没有 embedUrl，给了 path 就会点进一个没有页面的 /embed/:key
  it('纯分组父节点不给 path，点它只展开', async () => {
    serviceOpsApi.entries.mockResolvedValue({ data: GROUPED_TREE });
    const group = (await getDynamicServiceMenus()).find((m) => m.id === 'svc_marketing-group');
    expect(group.path).toBeUndefined();
    expect(group.children).toHaveLength(2);
  });

  it('未配 permCode 的条目缺省从紧（只有服务状态的码看得见）', async () => {
    serviceOpsApi.entries.mockResolvedValue({ data: [{ key: 'k', menuTitle: 'K', embedUrl: 'http://k' }] });
    expect((await getDynamicServiceMenus())[0].requires).toEqual(['platform:service:read']);
  });

  it('未登录不请求目录', async () => {
    storage.mockReturnValue(null);
    expect(await getDynamicServiceMenus()).toEqual([]);
    expect(serviceOpsApi.entries).not.toHaveBeenCalled();
  });

  it('目录接口报错只影响动态入口，不抛给调用方', async () => {
    serviceOpsApi.entries.mockRejectedValue(new Error('boom'));
    expect(await getDynamicServiceMenus()).toEqual([]);
  });
});

describe('getMenuTree 渲染分组菜单', () => {
  beforeEach(() => serviceOpsApi.entries.mockResolvedValue({ data: GROUPED_TREE }));

  it('超管能看到父菜单与两个子菜单', async () => {
    const tree = await getMenuTree(['*']);
    const group = tree.find((m) => m.id === 'svc_marketing-group');
    expect(group.children.map((c) => c.name)).toEqual(['营销管理', '营销任务']);
  });

  it('只持有一个子项权限码时，另一个子项被过滤掉，父菜单仍在', async () => {
    const tree = await getMenuTree(['marketing-service:marketing:read']);
    const group = tree.find((m) => m.id === 'svc_marketing-group');
    expect(group.children.map((c) => c.id)).toEqual(['svc_marketing-admin']);
  });

  // 父节点没有 path，子项全被挡掉后不能留一个点不动的空壳
  it('所有子项都无权限时，父菜单自己消失', async () => {
    const tree = await getMenuTree(['platform:other:read']);
    expect(tree.find((m) => m.id === 'svc_marketing-group')).toBeUndefined();
  });
});

/**
 * 配置中心的子菜单是**合并**动态文档项，不是覆盖。
 *
 * ⚠️ **这组断言必须自己注入一个静态子项。** config_center 今天有 0 个静态子菜单，
 * 所以覆盖式(`children: dynamicDocMenus`)与合并式给出的结果**完全相同**——
 * 第一版断言就是这么写的，把覆盖式改回去照样全绿，等于什么都没验。
 * 这也正是这个缺陷被记为「已验证」却长期没人碰的原因：它在当前数据下不可观测。
 *
 * 所以下面临时往真实的 SYSTEM_ROUTES 里塞一条静态子项(afterEach 复原)。
 * 改动共享模块常量不好看，但这是唯一能让断言有判别力的办法。
 */
describe('getFullMenuConfig 合并配置中心子菜单', () => {
  const STATIC_CHILD = {
    id: 'cc_static_probe',
    name: '静态探针',
    requires: ['platform:content:read'],
    parentId: 'config_center',
  };
  let cc;
  let original;

  // getDynamicDocumentMenus 的三个门槛,少一个就静默返回 []:
  // ① storage("access-token") 要有值(未登录不请求) ② 数据在 data.list
  // ③ 每项要有 description(它就是菜单名)且 showOnMenu 为真
  beforeEach(() => {
    cc = SYSTEM_ROUTES.find((r) => r.id === 'config_center');
    original = cc.children;
    cc.children = [STATIC_CHILD];

    storage.mockImplementation((k) => (k === 'access-token' ? 'tok' : undefined));
    serviceOpsApi.entries.mockResolvedValue({ data: [] });
    getMenusFromDocument.mockResolvedValue({
      success: true,
      data: { list: [{ id: '7', description: '某篇文档', showOnMenu: true }] },
    });
  });

  afterEach(() => {
    if (original === undefined) delete cc.children;
    else cc.children = original;
  });

  it('静态子菜单不被动态项冲掉，且静态在前', async () => {
    const merged = (await getFullMenuConfig()).find((m) => m.id === 'config_center');
    expect(merged.children.map((c) => c.id)).toEqual(['cc_static_probe', 'doc_7']);
  });

  it('文档接口返回空时，静态子菜单原样保留', async () => {
    getMenusFromDocument.mockResolvedValue({ success: true, data: { list: [] } });
    const merged = (await getFullMenuConfig()).find((m) => m.id === 'config_center');
    expect(merged.children).toEqual([STATIC_CHILD]);
  });

  it('config_center 之外的菜单项不受影响', async () => {
    const menus = await getFullMenuConfig();
    expect(menus.length).toBe(SYSTEM_ROUTES.length);
  });
});
