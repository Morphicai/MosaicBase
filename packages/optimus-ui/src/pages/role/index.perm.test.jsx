/**
 * 角色页四个按钮各读哪个码。
 *
 * 这组断言防的是**接反**：把「权限」按钮挂到 `platform:role:write` 上，
 * 权限管理员（只有 `permission:write`）就一个按钮都点不了——而本次变更
 * 拆码的全部目的就是让他点得了那一个。`hasPerm` 自己的判定另有测试，
 * 这里只看页面把哪个码交给了哪个按钮。
 *
 * 用「置灰 + tooltip」而不是隐藏：一行里按钮全没了，看起来像数据坏了。
 *
 * ⚠️ 行内三个按钮**必须等表格加载出行**才存在。空表格里
 * `getByRole('button', {name:/权限/})` 找不到东西，写成宽松正则就会
 * 悄悄匹配到工具栏那颗，断言变成永真。所以下面一律 `await` 取行内按钮。
 */
import { render, screen, waitFor } from '@testing-library/react';
import RoleManagement from './index';
import RoleService from '../../services/RoleService';
import { globalPermissionManager } from '../../utils/PermissionManager';

jest.mock('../../services/RoleService', () => ({
    __esModule: true,
    default: { list: jest.fn() },
}));

// CRA 的 jest 配置开了 `resetMocks: true`,每个用例前会清掉所有 jest.fn() 的
// **实现**。所以两件事都得在 beforeEach 里重建,写在外面会被清成返回 undefined:
//
// 1. `RoleService.list` —— 返回 undefined 时页面 catch 住报「获取角色列表失败」,
//    表格空着,行内按钮根本不渲染,断言只会说「找不到管理员」而不是找不到按钮
// 2. `matchMedia` —— setupTests.js 里那份被清掉后,ProTable 解构 `{ matches }`
//    直接炸成「Something went wrong」。别去动 setupTests,那里写的是对的
beforeEach(() => {
    RoleService.list.mockResolvedValue({
        data: [{ id: 1, name: '管理员', remark: '', createDate: '2026-01-01T00:00:00Z' }],
        success: true,
        total: 1,
    });
    window.matchMedia = jest.fn().mockImplementation((q) => ({
        matches: false,
        media: q,
        onchange: null,
        addListener: jest.fn(),
        removeListener: jest.fn(),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        dispatchEvent: jest.fn(),
    }));
});

afterEach(() => globalPermissionManager.setUserPermissions([]));

/**
 * 渲染并等到表格那一行出来，返回四颗按钮。
 *
 * 按文本扫 `<button>` 而不是 `getByRole('button', {name})`——后者在这个页面
 * 上一次要 24 秒（antd Tooltip 包了一层，无障碍名计算退化），五个用例就是两分钟。
 * 按文本取一样精确，因为这四颗的 textContent 就是这四个词。
 */
const showRow = async (perms) => {
    globalPermissionManager.setUserPermissions(perms);
    render(<RoleManagement />);
    await waitFor(() => expect(screen.getByText('管理员')).toBeInTheDocument());
    const exact = (label) => {
        const hits = [...document.querySelectorAll('button')].filter((b) => b.textContent === label);
        expect(hits).toHaveLength(1); // 多于一颗说明取错了，别让断言落到工具栏那颗上
        return hits[0];
    };
    return { perm: exact('权限'), edit: exact('编辑'), del: exact('删除'), add: exact('新增角色') };
};

test('权限管理员（permission:write + role:read）：只有「权限」能点', async () => {
    const b = await showRow(['platform:permission:*', 'platform:role:read']);
    expect(b.perm).toBeEnabled(); // 拆码的目的就是这一颗
    expect(b.edit).toBeDisabled();
    expect(b.del).toBeDisabled();
    expect(b.add).toBeDisabled();
});

test('角色管理员（role:write）：增删改能点，「权限」不能', async () => {
    const b = await showRow(['platform:role:*']);
    expect(b.perm).toBeDisabled();
    expect(b.edit).toBeEnabled();
    expect(b.del).toBeEnabled();
    expect(b.add).toBeEnabled();
});

test('超管（*）：四颗全能点', async () => {
    const b = await showRow(['*']);
    for (const el of Object.values(b)) expect(el).toBeEnabled();
});

test('只读：四颗全灰', async () => {
    const b = await showRow(['platform:role:read']);
    for (const el of Object.values(b)) expect(el).toBeDisabled();
});

test('权限未加载：四颗全灰（fail-closed，不给人白点一次的机会）', async () => {
    const b = await showRow([]);
    for (const el of Object.values(b)) expect(el).toBeDisabled();
});
