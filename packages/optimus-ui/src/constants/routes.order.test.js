/**
 * 菜单顺序：`orderNum` 是否真的生效，以及生效后可见顺序有没有变。
 *
 * ## 为什么需要这组断言
 *
 * `orderNum` 长期是个**装饰字段**：19 个顶层节点都认真填了值，但
 * `getMenuTree` → `filterMenus` 整条渲染链上没有任何 `sort`，顺序完全由
 * `SYSTEM_ROUTES` 的数组位置决定。后果是"改了没反应"——而且不报错，
 * 只会让人以为自己改错了地方。同期的旁证：`getDynamicServiceMenus` 里
 * 所有服务条目写死 `orderNum: 50`（因为反正不生效），`getDynamicDocumentMenus`
 * 拿 `parseInt(doc.id)`（文档主键，与展示顺序无关）。
 *
 * 直接按当时的值排序会重排 19 个顶层里的 18 个：两个 44、两个 998、两个 0，
 * 值来自"菜单还存在库里"的年代。所以做法是**先把当时实际可见的顺序固化进
 * orderNum，再启用排序**——本文件第一组就是那次固化的钉桩。
 *
 * ## 判据分三半，缺一条都不够
 *
 * 1. **顺序没变**（第一组）：固化的编号排出来必须与固化前逐项相同。
 *    只有这条的话，把 `.sort()` 删掉照样绿——因为数组顺序本来就对
 * 2. **排序真的生效**（第二组）：改 `orderNum` 必须能改顺序。
 *    这条才是把字段从装饰变成权威的验收，也是删掉 `.sort()` 时唯一会红的
 * 3. **不会再退化**（第四组）：`validateRouteConfig` 要能在编号重号、越过动态
 *    保留段、或干脆漏写时出声。字段当年就是因为「写错也没人发现」才烂掉的
 */
import { getMenuTree, validateRouteConfig, SYSTEM_ROUTES } from './routes';
import { serviceOpsApi } from '../apis/serviceOps';
import { getMenusFromDocument } from '../apis/document';
import storage from '../shared/utils/storage';

jest.mock('../apis/serviceOps', () => ({ serviceOpsApi: { entries: jest.fn() } }));
jest.mock('../apis/document', () => ({ getMenusFromDocument: jest.fn() }));
jest.mock('../shared/utils/storage', () => ({ __esModule: true, default: jest.fn() }));

beforeEach(() => {
  jest.clearAllMocks();
  storage.mockReturnValue('tok');
  getMenusFromDocument.mockResolvedValue({ success: true, data: { list: [] } });
  serviceOpsApi.entries.mockResolvedValue({ data: [] });
});

/** 顶层可见 id，按渲染顺序 */
const topIds = async (perms = ['*']) => (await getMenuTree(perms)).map((m) => m.id);

/** 某个容器的可见子项 id，按渲染顺序 */
const childIds = async (id, perms = ['*']) =>
  ((await getMenuTree(perms)).find((m) => m.id === id)?.children || []).map((c) => c.id);

describe('可见顺序与启用排序前逐项一致（固化钉桩）', () => {
  // 这份名单不是"设计出来的顺序",是**启用 sort 之前实测跑出来的顺序**。
  // 它比 SYSTEM_ROUTES 短：embed_app / form_fill / setup_page 是 hidden,
  // dictionary_data_management / user_profile 是 displayNone 或非 MENU 类型;
  // config_center 没有静态子项又没有 path,所以只在有动态文档时才出现
  const TOP_ORDER = [
    'dashboard',
    'permission_management',
    'article_management',
    'form_management',
    'data_collections',
    'i18n_management',
    'agent_console',
    'service_ops',
    'content_management',
    'activity_config_center',
    'business_data',
    'system_management',
    'help_center',
  ];

  it('顶层顺序未变', async () => {
    expect(await topIds()).toEqual(TOP_ORDER);
  });

  it.each([
    ['permission_management', ['user_list', 'role_management']],
    ['article_management', ['category_management', 'all_articles', 'news_articles', 'activity_articles']],
    [
      'content_management',
      ['document_management', 'file_management', 'document_preview_editor', 'content_short_link'],
    ],
    ['activity_config_center', ['activity_management', 'reward_claim_record']],
    ['business_data', ['order_management', 'appointment']],
    ['system_management', ['operation_log', 'database_backup', 'dictionary_management', 'short_token']],
  ])('%s 的子项顺序未变', async (id, expected) => {
    expect(await childIds(id)).toEqual(expected);
  });

  // 顶层编号步长为 10、层内从 10 起——留出插入空间。没有空隙的话
  // "在两项之间插一条"就得改后面所有项,那正是当年编号退化成 44/44/998/998 的原因
  it('顶层编号严格递增', async () => {
    const nums = (await getMenuTree(['*'])).map((m) => m.orderNum);
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
    expect(new Set(nums).size).toBe(nums.length);
  });
});

describe('排序真的生效（把字段从装饰变成权威）', () => {
  let target;
  let original;

  beforeEach(() => {
    target = SYSTEM_ROUTES.find((r) => r.id === 'help_center');
    original = target.orderNum;
  });
  afterEach(() => {
    target.orderNum = original;
  });

  // 帮助中心在名单末尾(170)。给它一个比工作台(10)更小的值,它必须跑到第一位。
  // **删掉 filterMenus 里的 .sort() 时这条会红**——第一组不会
  it('把末位项的 orderNum 改到最小 → 它排到第一位', async () => {
    target.orderNum = 1;
    expect((await topIds())[0]).toBe('help_center');
  });

  it('改回原值 → 回到末位（证明上一条不是别的原因造成的）', async () => {
    target.orderNum = original;
    expect((await topIds()).at(-1)).toBe('help_center');
  });

  // 同值必须保持数组顺序:服务目录条目的顺序由后端 sortOrder 排好、
  // listEmbedEntries() 只保序不把该字段带出来,前端一重排就等于把后端配的顺序丢了。
  //
  // 这条防的**不是** Array#sort 不稳定(它自 ES2019 起由规范保证),而是有人给
  // 比较器加第二排序键(`|| a.id.localeCompare(b.id)` 之类)。所以要挑一对
  // **数组顺序与字典序相反**的:system_management 在数组里靠前,但 id 字典序靠后。
  // 加了 id 兜底的话这两项会互换
  it('orderNum 相同时保持数组顺序，不引入第二排序键', async () => {
    const sm = SYSTEM_ROUTES.find((r) => r.id === 'system_management');
    target.orderNum = sm.orderNum;
    const ids = await topIds();
    expect('help_center' < 'system_management').toBe(true); // 字典序与数组顺序相反,断言才有区分力
    expect(ids.indexOf('system_management')).toBeLessThan(ids.indexOf('help_center'));
  });
});

describe('动态项落在保留段，永远排在静态项之后', () => {
  const SVC = [
    { key: 'svc-a', menuTitle: 'A 服务', embedUrl: 'http://a/' },
    { key: 'svc-b', menuTitle: 'B 服务', embedUrl: 'http://b/' },
    { key: 'svc-c', menuTitle: 'C 服务', embedUrl: 'http://c/' },
  ];

  it('服务条目排在所有静态顶层项之后', async () => {
    serviceOpsApi.entries.mockResolvedValue({ data: SVC });
    const ids = await topIds();
    const firstSvc = ids.findIndex((i) => i.startsWith('svc_'));
    expect(firstSvc).toBeGreaterThan(-1);
    expect(ids.slice(firstSvc).every((i) => i.startsWith('svc_'))).toBe(true);
  });

  // 后端已按 sortOrder ASC, id ASC 排好,前端只能保序。写死 orderNum: 50 的旧实现
  // 在启用排序后会让三条服务挤成同值——那时顺序全靠稳定排序兜,一旦有人
  // 在中间插入静态项就会穿插进来
  it('服务条目之间保持接口返回的顺序', async () => {
    serviceOpsApi.entries.mockResolvedValue({ data: SVC });
    const ids = (await topIds()).filter((i) => i.startsWith('svc_'));
    expect(ids).toEqual(['svc_svc-a', 'svc_svc-b', 'svc_svc-c']);
  });

  it('服务分组的子项也保持接口顺序', async () => {
    serviceOpsApi.entries.mockResolvedValue({
      data: [
        {
          key: 'grp',
          menuTitle: '分组',
          children: [
            { key: 'g1', menuTitle: '一', embedUrl: 'http://x/?v=1' },
            { key: 'g2', menuTitle: '二', embedUrl: 'http://x/?v=2' },
          ],
        },
      ],
    });
    expect(await childIds('svc_grp')).toEqual(['svc_g1', 'svc_g2']);
  });

  // 原实现用 `parseInt(doc.id)` 当 orderNum。文档 id=7 的话就是 7,
  // 启用排序后会插到工作台(10)前面去——而它本该是 config_center 的子项、
  // 排在静态子项之后
  it('动态文档不受 doc.id 影响，按接口顺序排（id 大的在前也不会被重排）', async () => {
    getMenusFromDocument.mockResolvedValue({
      success: true,
      data: {
        list: [
          { id: '900', description: '先返回的', showOnMenu: true },
          { id: '3', description: '后返回的', showOnMenu: true },
        ],
      },
    });
    expect(await childIds('config_center')).toEqual(['doc_900', 'doc_3']);
  });

  it('动态文档排在 config_center 的静态子项之后', async () => {
    const cc = SYSTEM_ROUTES.find((r) => r.id === 'config_center');
    const originalChildren = cc.children;
    // 静态子项要能进 filterMenus 就得是 MENU 类型且有 path
    cc.children = [
      {
        id: 'cc_static_probe',
        name: '静态探针',
        requires: ['platform:content:read'],
        type: 1,
        path: '/cc-probe',
        orderNum: 10,
      },
    ];
    getMenusFromDocument.mockResolvedValue({
      success: true,
      data: { list: [{ id: '1', description: '文档', showOnMenu: true }] },
    });
    try {
      expect(await childIds('config_center')).toEqual(['cc_static_probe', 'doc_1']);
    } finally {
      if (originalChildren === undefined) delete cc.children;
      else cc.children = originalChildren;
    }
  });
});

/**
 * `validateRouteConfig` 的 orderNum 自检。
 *
 * 这组存在的理由就是这个字段**烂掉过一次**：值可以随手写而没人发现（两个 44、
 * 两个 998、两个 0），因为渲染链上没有任何 sort。字段现在是权威的，自检要能
 * 在它再次退化时出声。
 */
describe('validateRouteConfig 的 orderNum 自检', () => {
  /** 改一个节点的 orderNum，跑自检，改回来 */
  const withOrderNum = (node, value, fn) => {
    const had = 'orderNum' in node;
    const original = node.orderNum;
    if (value === undefined) delete node.orderNum;
    else node.orderNum = value;
    try {
      return fn(validateRouteConfig());
    } finally {
      if (had) node.orderNum = original;
      else delete node.orderNum;
    }
  };

  const top = (id) => SYSTEM_ROUTES.find((r) => r.id === id);

  it('当前配置零 error 零 warning', () => {
    const r = validateRouteConfig();
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  // 静态项跨进保留段 = 会被服务菜单夹在中间,是真错不是风格问题
  it('静态项越过 DYNAMIC_ORDER_BASE → error', () => {
    withOrderNum(top('help_center'), 10000, (r) => {
      expect(r.errors.join()).toContain('保留段');
      expect(r.isValid).toBe(false);
    });
  });

  // 同层重号由稳定排序兜着,不算错;但那两项之间插不进东西,是该重排的信号
  it('同层重号 → warning（不是 error）', () => {
    withOrderNum(top('help_center'), top('dashboard').orderNum, (r) => {
      expect(r.warnings.join()).toContain('都是 10');
      expect(r.isValid).toBe(true);
    });
  });

  // 递归得下到子层。只查顶层的话 19 个节点绿了,40 个子节点一个没查
  it('子层重号也查得到（自检确实递归）', () => {
    const sm = top('system_management');
    const st = sm.children.find((c) => c.id === 'short_token');
    withOrderNum(st, 10, (r) => {
      expect(r.warnings.join()).toContain('system_management 下');
      expect(r.warnings.join()).toContain('short_token');
    });
  });

  it('缺 orderNum → warning（会静默排到同层最前）', () => {
    withOrderNum(top('help_center'), undefined, (r) => {
      expect(r.warnings.join()).toContain('没有 orderNum');
    });
  });
});
