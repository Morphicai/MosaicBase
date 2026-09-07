/**
 * PermButton 的行为。
 *
 * 重点不是「没权限会置灰」（那太显然），而是三件容易写错、且写错了不报错的事：
 *
 * 1. **无权限时不能套 Popconfirm。** antd 的 disabled 按钮不触发 onConfirm，
 *    但 Popconfirm 仍接管 hover——于是 tooltip 弹不出来，用户看到一颗灰按钮、
 *    点不动、也没有任何解释。角色页当初是手写 `canWrite ? <Popconfirm> : <Tooltip>`
 *    分支绕开的，这个组件把那段分支收进来
 * 2. **业务禁用与权限禁用都要生效**，但 tooltip 只在"因为权限"时出现——
 *    业务原因有它自己的说明（`内置分类不能删除`），套上权限文案会误导
 * 3. **fail-closed**：权限还没加载完（空数组）时必须是灰的，不给人白点一次的机会
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PermButton from './PermButton';
import { globalPermissionManager } from '../../utils/PermissionManager';

// CRA 的 jest 开了 resetMocks: true，setupTests 里那份 matchMedia 每个用例前被清掉，
// antd 解构 `{ matches }` 会直接炸。别去改 setupTests，那里写的是对的
beforeEach(() => {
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
 * 直接取按钮元素，不按文本找。
 *
 * ⚠️ antd 会给**恰好两个中日韩字符且没有图标**的按钮插一个空格：
 * `删除` 渲染成 `删 除`，于是 `getByText('删除')` 找不到。角色页那组测试没踩到
 * 只是因为那几颗都带 `icon`（带图标就不插）。按文本取按钮时要么给三个字以上的
 * 文案，要么像这里一样取元素。
 */
const btn = () => document.querySelector('button');

const setup = (perms, props = {}) => {
  globalPermissionManager.setUserPermissions(perms);
  return render(
    <PermButton code="platform:content:write" what="增删改内容" {...props}>
      删除
    </PermButton>,
  );
};

test('持有码 → 可点', () => {
  setup(['platform:content:write']);
  expect(btn()).toBeEnabled();
});

test('通配码同样命中（判定复用 canAny，与后端同一份实现）', () => {
  setup(['platform:content:*']);
  expect(btn()).toBeEnabled();
});

test('只有 read → 置灰', () => {
  setup(['platform:content:read']);
  expect(btn()).toBeDisabled();
});

test('权限未加载 → 置灰（fail-closed）', () => {
  setup([]);
  expect(btn()).toBeDisabled();
});

test('无权限时给出缺哪个权限的说明', async () => {
  setup([]);
  await userEvent.hover(btn());
  expect(await screen.findByText('你没有「增删改内容」的权限')).toBeInTheDocument();
});

describe('Popconfirm 那个坑', () => {
  const onConfirm = jest.fn();
  const confirm = { title: '确定删除？', onConfirm };

  beforeEach(() => onConfirm.mockClear());

  test('有权限 → 点了先出确认框，不直接执行', async () => {
    setup(['platform:content:write'], { confirm });
    await userEvent.click(btn());
    expect(await screen.findByText('确定删除？')).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  // 这条是本组件存在的主要理由。无权限时若仍套着 Popconfirm，
  // hover 被它接管 → tooltip 不出现 → 用户得不到任何解释
  test('无权限 → 不套 Popconfirm，hover 能看到权限说明', async () => {
    setup([], { confirm });
    expect(btn()).toBeDisabled();
    await userEvent.hover(btn());
    expect(await screen.findByText('你没有「增删改内容」的权限')).toBeInTheDocument();
    expect(screen.queryByText('确定删除？')).not.toBeInTheDocument();
  });
});

describe('业务禁用与权限禁用互不吞并', () => {
  test('有权限但业务禁用 → 置灰，且不显示权限文案', async () => {
    setup(['platform:content:write'], { disabled: true });
    expect(btn()).toBeDisabled();
    await userEvent.hover(btn());
    expect(screen.queryByText('你没有「增删改内容」的权限')).not.toBeInTheDocument();
  });

  test('无权限但业务允许 → 置灰，且显示权限文案', async () => {
    setup([], { disabled: false });
    expect(btn()).toBeDisabled();
    await userEvent.hover(btn());
    expect(await screen.findByText('你没有「增删改内容」的权限')).toBeInTheDocument();
  });
});
