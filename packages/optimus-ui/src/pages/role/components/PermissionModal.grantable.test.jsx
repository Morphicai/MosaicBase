/**
 * PermissionModal 消费新数据源(`subapp-manifest-registration` 9.2/9.3/9.4)。
 *
 * 数据源本身(getGrantableCodes 怎么合并后端目录与前端菜单)在
 * `constants/routes.grantable.test.js` 里测过,这里只测**弹窗怎么用它**:
 * purpose 展示、三档回填、以及最要紧的回归——打开不改直接保存权限不变。
 * 那条一旦破了,是"点开一下权限弹窗、什么都没做"就把角色权限静默改掉。
 */
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import PermissionModal from './PermissionModal';
import RoleService from '../../../services/RoleService';
import { getGrantableCodes } from '../../../constants/routes';
import { initUserProfile } from '../../../shared/hooks/useAuth';

jest.mock('../../../services/RoleService', () => ({
    __esModule: true,
    default: { getRoleMenus: jest.fn(), updateRoleMenus: jest.fn() },
}));
jest.mock('../../../constants/routes', () => ({
    ...jest.requireActual('../../../constants/routes'),
    getGrantableCodes: jest.fn(),
}));
jest.mock('../../../shared/hooks/useAuth', () => ({ initUserProfile: jest.fn() }));

const CATALOG = [
    { resource: 'marketing-service:cache', purpose: '积分缓存刷新。无页面,只有一个 POST 接口', actions: ['write'], pages: [], dynamic: true },
    { resource: 'platform:content', purpose: '文章、分类、版本与 AI 写作辅助', actions: ['read', 'write'], pages: ['全部文章'], dynamic: false },
];

beforeEach(() => {
    jest.clearAllMocks();
    initUserProfile.mockReturnValue({ type: 1 }); // 非超管,默认路径
    getGrantableCodes.mockResolvedValue(CATALOG);
    window.matchMedia = jest.fn().mockImplementation((q) => ({
        matches: false, media: q, onchange: null,
        addListener: jest.fn(), removeListener: jest.fn(),
        addEventListener: jest.fn(), removeEventListener: jest.fn(), dispatchEvent: jest.fn(),
    }));
});

const openWith = async (heldCodes) => {
    RoleService.getRoleMenus.mockResolvedValue({ success: true, data: heldCodes });
    render(
        <PermissionModal open onCancel={() => {}} onOk={() => {}} roleInfo={{ id: '2', name: '运营' }} />,
    );
    await waitFor(() => expect(screen.getByText('marketing-service:cache')).toBeInTheDocument());
};

test('无页面的资源显示用途,不是空白', async () => {
    await openWith([]);
    expect(screen.getByText(/积分缓存刷新/)).toBeInTheDocument();
});

test('有页面的资源同时显示用途与可进入的页面', async () => {
    await openWith([]);
    expect(screen.getByText(/文章、分类、版本与 AI 写作辅助/)).toBeInTheDocument();
    expect(screen.getByText(/可进入：全部文章/)).toBeInTheDocument();
});

// 9.4 之一:三档正确回填
test('已持有的通配码回填成"读写"档', async () => {
    await openWith(['platform:content:*']);
    const row = screen.getByText('platform:content').closest('div[style*="display: flex"]');
    expect(row).toBeTruthy();
    // antd Radio.Group 用 aria-checked 标记选中项
    const checked = row.querySelector('label.ant-radio-button-wrapper-checked');
    expect(checked).toHaveTextContent('读写');
});

// 9.4 之二:打开不改直接保存权限不变——本次改造最容易破的回归。
//
// 「不变」现在指**档位不变**,不再是"字符串完全相同"。`permission-model-gaps`
// 缺口①把 codesForLevel 的 FULL 从笼统的 `ns:res:*` 改成该资源实际存在的
// 具体动作码,所以已持有的是**迁移前**通配形态时,保存会把它改写成具体动作码
// ——这正是这次改造要做的事,不是缺陷。已持有的是**迁移后**具体动作码时,
// 才会原样落回,见下一条。
test('打开不改直接保存,持有的已是具体动作码时原样落回', async () => {
    const held = ['platform:content:read', 'platform:content:write', 'marketing-service:cache:write'];
    const onOk = jest.fn();
    RoleService.getRoleMenus.mockResolvedValue({ success: true, data: held });
    RoleService.updateRoleMenus.mockResolvedValue({ success: true });
    render(<PermissionModal open onCancel={() => {}} onOk={onOk} roleInfo={{ id: '2', name: '运营' }} />);
    await waitFor(() => expect(screen.getByText('marketing-service:cache')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    await waitFor(() => expect(RoleService.updateRoleMenus).toHaveBeenCalled());
    const [, savedCodes] = RoleService.updateRoleMenus.mock.calls[0];
    expect([...savedCodes].sort()).toEqual([...held].sort());
});

test('持有的是迁移前的通配形态时,保存会展开成具体动作码——这是有意的改写,不是回归', async () => {
    const held = ['platform:content:*', 'marketing-service:cache:*'];
    RoleService.getRoleMenus.mockResolvedValue({ success: true, data: held });
    RoleService.updateRoleMenus.mockResolvedValue({ success: true });
    render(<PermissionModal open onCancel={() => {}} onOk={() => {}} roleInfo={{ id: '2', name: '运营' }} />);
    await waitFor(() => expect(screen.getByText('marketing-service:cache')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    await waitFor(() => expect(RoleService.updateRoleMenus).toHaveBeenCalled());
    const [, savedCodes] = RoleService.updateRoleMenus.mock.calls[0];
    // 字符串不再相同(通配 → 具体动作码),但没有丢权限、也没有多出没请求过的权限
    expect([...savedCodes].sort()).toEqual(
        ['marketing-service:cache:write', 'platform:content:read', 'platform:content:write'],
    );
});

test('manifest 删除资源后,已授予的码仍作为孤儿码原样保留', async () => {
    const held = ['marketing-service:marketing:read'];
    RoleService.getRoleMenus.mockResolvedValue({ success: true, data: held });
    RoleService.updateRoleMenus.mockResolvedValue({ success: true });
    render(<PermissionModal open onCancel={() => {}} onOk={() => {}} roleInfo={{ id: '2', name: '运营' }} />);
    await waitFor(() => expect(screen.getByText(/另有 1 个码不属于上面任何资源/)).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    await waitFor(() => expect(RoleService.updateRoleMenus).toHaveBeenCalled());
    const [, savedCodes] = RoleService.updateRoleMenus.mock.calls[0];
    expect(savedCodes).toEqual(held);
});
