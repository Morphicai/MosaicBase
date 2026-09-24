/**
 * 路由级权限守卫。
 *
 * 路由全量注册，能不能进由这里判——不再靠"没权限就不生成 <Route>"。
 * 旧做法下无权限的 URL 会落到 `path="*"` 吃 404：收藏的链接、别人发来的链接，
 * 点开都显示"页面不存在"，既误导又没法自助排查。
 *
 * **这不是安全边界。** `routes.js` 编译进 bundle，路由表和权限码本来就是公开的；
 * 真正的边界是后端 `@Perm`。藏与不藏的安全性一样，所以按体验选。
 */
import React, { Suspense } from 'react';
import { Result, Button, Typography } from 'antd';
import { useNavigate } from 'react-router-dom';
import { canAccessRoute } from '../constants/routes';

const { Text } = Typography;

const RouteLoading = () => (
  <div style={{ padding: 50, textAlign: 'center' }}>加载中...</div>
);

/**
 * @param {Array<string>} userPermissions 当前用户持有的权限码
 * @param {Object} route getReactRoutes() 的一项，带 requires / public
 * @param {React.ComponentType} component 页面组件（懒加载）
 */
const RequirePerm = ({ userPermissions = [], isSuperAdmin = false, route, component: Component }) => {
  const navigate = useNavigate();
  const permitted = canAccessRoute(userPermissions, route) || (route?.superAdmin === true && isSuperAdmin);

  if (!permitted) {
    return (
      <Result
        status="403"
        title="无权限访问"
        subTitle={
          <span>
            需要
            {route?.superAdmin ? <Text code>系统超级管理员</Text> : (route?.requires || []).map((code) => (
              <Text code key={code}>{code}</Text>
            ))}
            权限，请联系管理员开通
          </span>
        }
        extra={<Button type="primary" onClick={() => navigate('/')}>返回工作台</Button>}
      />
    );
  }

  // 只有判定通过才渲染——懒加载的 import() 因此不会被触发
  return (
    <Suspense fallback={<RouteLoading />}>
      <Component />
    </Suspense>
  );
};

export default RequirePerm;
