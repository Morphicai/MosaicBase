import React, { useState, useEffect, useCallback, Suspense } from "react";
import { HashRouter as Router } from "react-router-dom";
import { Ability } from "@casl/ability";
import { Spin } from "antd";

import Panel from "./shared/components/Panel";
import Login from "./shared/components/Login";
import useAuth from "./shared/hooks/useAuth";
import { ThemeProvider } from "./theme/ThemeProvider";
// 传统路由相关导入已移除，现在只使用常量路由

import {
  GlobalProvider,
  GlobalConsumer,
} from "./shared/contexts/useGlobalContext";
import { CategoryProvider } from "./shared/contexts/CategoryContext";

// 导入新的基于常量的组件
import { FunctionalRouteManager } from "./router/RouteManager";
import PublicRoutes from "./router/PublicRoutes";
import { generateCASLRules, getMenuTree } from "./constants/routes.js";
import { globalPermissionManager } from "./utils/PermissionManager";

// 导入权限API
import { getUserPermissionCodes } from "./apis/permission";
// 导入系统安装API
import { setupApi } from "./apis/setup";
import { setSystemInitializationStatus } from "./shared/utils/systemStatus";

const ability = new Ability();

// 系统现在默认使用常量路由方案

// 获取用户权限的函数
const getUserPermissions = async (userId, userType) => {
  try {
    // 如果用户信息不完整，返回空权限
    if (!userId && userType === undefined) {
      return [];
    }

    // 超级管理员直接返回所有权限
    if (userType === 0) {
      return ['*'];
    }

    // 从API获取用户权限
    const permissions = await getUserPermissionCodes();
    return permissions;
  } catch (error) {
    console.error('获取用户权限失败:', error);
    // 降级处理：返回基础权限
    return ['Dashboard'];
  }
};

const Routers = ({ shouldUpdate }) => {
  const [routes, setRoutes] = useState([]);
  const [userPermissions, setUserPermissions] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isCheckingSetup, setIsCheckingSetup] = useState(true);
  const [isInitialized, setIsInitialized] = useState(true);
  const { isLogin, userInfo } = useAuth();
  const location = window.location;

  // 新的基于常量的路由初始化
  const initConstantRoutes = useCallback(async () => {
    try {
      setIsLoading(true);

      // 获取用户权限
      const permissions = await getUserPermissions(userInfo?.id, userInfo?.type);

      // 生成CASL规则
      const calsRules = generateCASLRules(permissions);

      // 更新权限管理器
      globalPermissionManager.setUserPermissions(permissions);
      ability.update(calsRules);

      // 生成菜单树（包含动态文档路由）
      const menuTree = await getMenuTree(permissions);

      setUserPermissions(permissions);
      setRoutes(menuTree);
    } catch (error) {
      console.error('常量路由初始化失败:', error);
    } finally {
      setIsLoading(false);
    }
  }, [userInfo]);

  // 传统路由初始化函数已移除，现在只使用常量路由

  // 检查系统初始化状态
  useEffect(() => {
    const checkSystemStatus = async () => {
      try {
        setIsCheckingSetup(true);
        const response = await setupApi.getStatus();
        if (response.success && response.data) {
          // 数据库检查失败时后端也会返回 isInitialized:false，那是"暂时查不到库"，
          // 不是"没装过"。这种情况绝不能把人押去安装页——按已初始化处理，
          // 让具体页面自己暴露连接错误。
          const statusAvailable = response.data.databaseStatus?.connected === true
            && response.data.apiStatus?.status === 'ok';
          const initialized = response.data.isInitialized || !statusAvailable;
          setIsInitialized(initialized);
          // 广播给挂在 Router 外层、不等待这条检查链路的其它 Provider
          // （比如 CategoryProvider）——它们只看 localStorage 里有没有
          // token 就会发请求，缺了这一步会在系统真正被判定为"未初始化"
          // 之前抢先发出请求、吃到 403（见 systemStatus.js 头注释）
          setSystemInitializationStatus(initialized);

          // 如果未初始化且当前不在 setup 页面，自动跳转
          if (!initialized) {
            const currentPath = location.hash.replace('#', '') || '/';
            if (currentPath !== '/setup') {
              window.location.hash = '/setup';
            }
          }
        }
      } catch (error) {
        console.error('检查系统状态失败:', error);
        // 如果检查失败，假设已初始化，避免阻塞用户
        setIsInitialized(true);
        setSystemInitializationStatus(true);
      } finally {
        setIsCheckingSetup(false);
      }
    };

    checkSystemStatus();
  }, []);

  // 使用useEffect来初始化路由
  useEffect(() => {
    // 同时检查 isLogin 和 userInfo 确保用户已登录且有有效的用户信息
    if (isLogin && userInfo && userInfo.username) {
      initConstantRoutes();
    }
  }, [isLogin, userInfo, shouldUpdate, initConstantRoutes]);

  // 如果正在检查系统状态，显示加载中
  if (isCheckingSetup) {
    return (
      <div style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        height: '100vh'
      }}>
        <Spin size="large" tip="正在检查系统状态..." />
      </div>
    );
  }

  // 如果未初始化，强制显示安装页面
  if (!isInitialized) {
    return <PublicRoutes />;
  }

  // 如果访问的是公开页面，直接显示公开路由
  if (!isLogin) {
    // 检查当前路径是否为公开页面
    const currentPath = location.hash.replace('#', '') || '/';
    // /f/<slug> 是动态表单的公开填报页——不登录才发得出问卷,这里必须放行
    if (currentPath === '/help' || currentPath === '/setup' || currentPath.startsWith('/f/')) {
      return <PublicRoutes />;
    }
    return <Login />;
  }

  if (isLoading) {
    return (
      <div style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        height: '100vh'
      }}>
        <Spin size="large" tip="系统初始化中..." />
      </div>
    );
  }

  return (
    <Panel
      routes={routes}
      useConstantRoutes={true}
      userPermissions={userPermissions}
    >
      <Suspense fallback={<Spin size="large" tip="页面加载中..." />}>
        <FunctionalRouteManager
          userPermissions={userPermissions}
          isSuperAdmin={Number(userInfo?.type) === 0}
        />
      </Suspense>
    </Panel>
  );
};

export default function App() {
  return (
    <ThemeProvider>
      <GlobalProvider>
        <CategoryProvider>
          <Router>
            <GlobalConsumer>
              {(value) => <Routers {...value} />}
            </GlobalConsumer>
          </Router>
        </CategoryProvider>
      </GlobalProvider>
    </ThemeProvider>
  );
}
