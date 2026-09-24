/**
 * 路由守卫。重点验三件事：
 * 1. 无权限给「无权限」而不是 404——这是改成守卫的全部理由
 * 2. 提示里写明缺哪个码,否则用户还是只能去问人
 * 3. 判定不通过时**不触发懒加载**,否则等于把不该给的代码也下发了
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RequirePerm from './RequirePerm';

const Page = () => <div>页面内容</div>;
const route = (extra) => ({ id: 'x', name: '分类管理', requires: ['platform:content:read'], ...extra });

const show = (perms, r = route(), Comp = Page, isSuperAdmin = false) =>
  render(
    <MemoryRouter>
      <RequirePerm userPermissions={perms} isSuperAdmin={isSuperAdmin} route={r} component={Comp} />
    </MemoryRouter>,
  );

test('持有所需码 → 渲染页面', () => {
  show(['platform:content:read']);
  expect(screen.getByText('页面内容')).toBeInTheDocument();
});

test('不持有 → 给「无权限」而不是 404', () => {
  show(['platform:other:read']);
  expect(screen.getByText('无权限访问')).toBeInTheDocument();
  expect(screen.queryByText('页面内容')).not.toBeInTheDocument();
  expect(screen.queryByText(/页面不存在/)).not.toBeInTheDocument();
});

test('提示里写明缺的是哪个码', () => {
  show([]);
  expect(screen.getByText('platform:content:read')).toBeInTheDocument();
});

test('超管通吃', () => {
  show(['*']);
  expect(screen.getByText('页面内容')).toBeInTheDocument();
});

test('public 页面不看权限', () => {
  show([], route({ requires: undefined, public: true }));
  expect(screen.getByText('页面内容')).toBeInTheDocument();
});

test('superAdmin 页面仅允许星号权限用户', () => {
  show([], route({ requires: undefined, superAdmin: true }));
  expect(screen.getByText('无权限访问')).toBeInTheDocument();
  show(['*'], route({ requires: undefined, superAdmin: true }));
  expect(screen.getByText('页面内容')).toBeInTheDocument();
});

test('superAdmin 页面在权限码初始化延迟时仍认可当前登录超管资料', () => {
  show([], route({ requires: undefined, superAdmin: true }), Page, true);
  expect(screen.getByText('页面内容')).toBeInTheDocument();
});

// 空数组直觉像"无限制",语义必须是最严——这条容易写反
test('requires 为空或缺失 → 拒绝', () => {
  show(['platform:content:read'], route({ requires: [] }));
  expect(screen.getByText('无权限访问')).toBeInTheDocument();
});

test('判定不通过时不触发懒加载', () => {
  const load = jest.fn(() => Promise.resolve({ default: Page }));
  show(['platform:nope:read'], route(), React.lazy(load));
  expect(load).not.toHaveBeenCalled();
});
