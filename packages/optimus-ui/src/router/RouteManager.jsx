/**
 * 路由管理器 - 完全基于常量的路由系统
 * 
 * 功能：
 * 1. 根据用户权限动态生成路由
 * 2. 支持懒加载组件
 * 3. 支持路由权限控制
 * 4. 统一的路由配置管理
 */

import React from 'react';
import { Routes, Route } from 'react-router-dom';
import { Spin } from 'antd';
import RequirePerm from './RequirePerm';
import { getReactRoutes, validateRouteConfig } from '../constants/routes.js';

// 路由加载中组件
const RouteLoading = () => (
  <div style={{
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    height: '200px'
  }}>
    <Spin size="large" tip="页面加载中..." />
  </div>
);

// 404页面组件
const NotFound = () => (
  <div style={{
    textAlign: 'center',
    padding: '50px',
    fontSize: '16px',
    color: '#666'
  }}>
    <h2>404 - 页面不存在</h2>
    <p>这条路径不存在。若是有权限问题，页面会明确提示缺哪个权限码，而不是这一页</p>
  </div>
);

/**
 * 路由管理器Hook版本
 */
export const useRouteManager = (userPermissions = []) => {
  const [routes, setRoutes] = React.useState([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState(null);

  React.useEffect(() => {
    try {
      // 验证路由配置
      const validation = validateRouteConfig();
      if (!validation.isValid) {
        throw new Error(`路由配置错误: ${validation.errors.join(', ')}`);
      }

      // 全量注册,不按权限过滤——能不能进由 <RequirePerm> 判
      const generatedRoutes = getReactRoutes();

      setRoutes(generatedRoutes);
      setError(null);
    } catch (err) {
      console.error('路由初始化失败:', err);
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  return { routes, isLoading, error };
};

/**
 * 函数式路由管理器组件
 */
export const FunctionalRouteManager = ({
  userPermissions = [],
  isSuperAdmin = false,
  fallbackComponent: FallbackComponent = NotFound
}) => {
  const { routes, isLoading, error } = useRouteManager(userPermissions);

  if (isLoading) {
    return <RouteLoading />;
  }

  if (error) {
    return (
      <div style={{
        textAlign: 'center',
        padding: '50px',
        color: 'red'
      }}>
        <h3>路由系统错误</h3>
        <p>{error}</p>
      </div>
    );
  }

  return (
    <Routes>
      {routes.map(route => {
        const { component: Component, path, id } = route;

        if (!Component) {
          console.warn(`路由 ${id} 缺少组件配置`);
          return null;
        }

        return (
          <Route
            key={id}
            path={path}
            element={
              <RequirePerm
                userPermissions={userPermissions}
                isSuperAdmin={isSuperAdmin}
                route={route}
                component={Component}
              />
            }
          />
        );
      })}

      {/* 404:仅用于"这条路径不存在"。"没权限"由 RequirePerm 给 403,两者必须分开 */}
      <Route path="*" element={<FallbackComponent />} />
    </Routes>
  );
};
