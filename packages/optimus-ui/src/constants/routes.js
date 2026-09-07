/**
 * 系统全量路由和菜单配置
 *
 * 完全基于常量的菜单和路由系统
 * - 所有菜单配置在此文件中定义
 * - 所有路由配置在此文件中定义
 * - 支持动态组件加载
 * - 支持权限控制
 */

import React from 'react';
import * as Icons from '@ant-design/icons';
import { getMenusFromDocument } from '../apis/document';
import { serviceOpsApi } from '../apis/serviceOps';
import storage from '../shared/utils/storage';
import { canAny as permCanAny } from '@optimus/permission';

// 菜单类型枚举
export const MENU_TYPES = {
  MENU: 1, // 菜单/目录
  TAB: 2, // 标签页
  // BUTTON: 3  // 按钮/操作 - 已移除，不再支持按钮级别权限控制
};

// 组件动态导入映射
export const COMPONENT_MAP = {
  Dashboard: React.lazy(() => import('../pages/dashboard')), // 工作台页面
  PermUsers: React.lazy(() => import('../pages/user/views')),
  PermRoles: React.lazy(() => import('../pages/role')), // 角色管理页面
  ContentManagement: React.lazy(() => import('../pages/document')), // 内容管理（父菜单，不直接使用）
  NewsManagement: React.lazy(() => import('../pages/news')), // 新闻管理页面
  ActivityManagement: React.lazy(() => import('../pages/activity')), // 活动管理页面
  Files: React.lazy(() => import('../pages/files/views')),
  DocumentManagement: React.lazy(() =>
    import('../pages/document/views/DocumentProTablePage')
  ), // 文案管理 - 使用 ProTable 版本
  UserProfile: React.lazy(() => import('../pages/system/views/Setting')),
  DocumentEdit: React.lazy(() => import('../pages/document/views/Edit')),
  DocumentPreviewEditor: React.lazy(() =>
    import('../pages/document/views/PreviewEditor')
  ), // 文档可视化编辑器
  HelpPage: React.lazy(() => import('../pages/help')), // 使用说明页面
  ConfigCenter: React.lazy(() => import('../pages/contact/views/Contact')), // 配置中心组件
  // 文章管理系统组件
  CategoryManagement: React.lazy(() => import('../pages/categories')), // 分类管理页面
  ArticleManagement: React.lazy(() => import('../pages/articles')), // 统一文章管理页面
  ArticleEditor: React.lazy(() =>
    import('../pages/articles/views/ArticleEditor')
  ), // 文章编辑器
  // 系统管理组件
  OperationLog: React.lazy(() => import('../pages/operation-log')), // 操作日志页面
  DatabaseBackup: React.lazy(() => import('../pages/database-backup')), // 数据库备份页面
  // 业务管理组件
  Appointment: React.lazy(() => import('../pages/appointment')), // 预约记录管理页面
  // 活动配置中心组件
  ActivityCenter: React.lazy(() => import('../pages/activity-center')), // 活动管理页面
  RewardClaimRecord: React.lazy(() => import('../pages/reward-claim-record')), // 奖励发放记录查看页面
  // 订单管理组件
  OrderManagement: React.lazy(() => import('../pages/order')), // 订单管理页面
  // 字典管理组件
  DictionaryManagement: React.lazy(() =>
    import('../pages/system/views/DictionaryManagement')
  ), // 字典管理页面（集合管理）
  DictionaryDataManagement: React.lazy(() =>
    import('../pages/system/views/DictionaryDataManagement')
  ), // 字典数据管理页面
  DictionaryList: React.lazy(() =>
    import('../pages/system/views/DictionaryList')
  ), // 字典集合列表页面
  DictionaryDetail: React.lazy(() =>
    import('../pages/system/views/DictionaryDetail')
  ), // 字典数据详情页面
  // 短链管理组件
  ContentShortLink: React.lazy(() => import('../pages/content/short-link')), // 短链管理页面（内容管理）
  ShortToken: React.lazy(() => import('../pages/system/short-token')), // ShortToken管理页面（系统管理）
  // 合伙人计划管理/合伙人数据管理/外部任务审核 三个静态路由已下线,改走
  // partner-service 的动态 embed 入口(菜单里的"合伙人服务",见
  // getDynamicServiceMenus)。原 pages/partner、pages/external-task-review、
  // pages/system/views/PartnerDataManagement 三处组件文件仍保留在磁盘上未删,
  // 是有意留到迁移收尾统一清理(openspec/changes/extract-partner-service
  // 的第 6 组),不是遗漏
  // 商品管理组件
  ProductManagement: React.lazy(() => import('../pages/product')), // 商品管理页面
  // 动态表单组件
  FormManagement: React.lazy(() => import('../pages/form')), // 表单管理
  DataCollectionManagement: React.lazy(() => import('../pages/data-collection')), // 数据集合
  I18nManagement: React.lazy(() => import('../pages/i18n')), // 多语言管理(CMS 自己的文案存储)
  AgentConsole: React.lazy(() => import('../pages/agent')), // 智能助理(agent-service 控制台)
  ServiceOps: React.lazy(() => import('../pages/service-ops')), // 服务状态(探测面板+事件流+目录登记)
  EmbedApp: React.lazy(() => import('../pages/embed')), // 服务目录动态入口宿主(/embed/:serviceKey)
  FormFill: React.lazy(() => import('../pages/form/FillPage')), // 公开填报页(免登录)
  // 系统安装组件
  Setup: React.lazy(() => import('../pages/setup')), // 系统安装页面
};

// 系统全量菜单和路由配置
export const SYSTEM_ROUTES = [
  // 1. 工作台
  {
    id: 'dashboard',
    name: '工作台',
    public: true, // 登录后的落地页,不该需要额外授权
    type: MENU_TYPES.MENU,
    path: '/',
    component: 'Dashboard',
    icon: 'DashboardOutlined',
    orderNum: 10,
    parentId: null,
    exact: true,
    description: '系统首页，展示工作台和数据概览',
  },

  // 2. 权限管理
  {
    id: 'permission_management',
    name: '权限管理',
    type: MENU_TYPES.MENU,
    icon: 'SafetyOutlined',
    orderNum: 20,
    parentId: null,
    description: '系统权限管理模块',
    children: [
      {
        id: 'user_list',
        name: '用户列表',
        requires: ['platform:user:read'],
        type: MENU_TYPES.MENU,
        path: '/sys/user',
        component: 'PermUsers',
        icon: 'UserOutlined',
        orderNum: 10,
        parentId: 'permission_management',
        exact: true,
        description: '系统用户列表管理',
      },
      {
        id: 'role_management',
        name: '角色管理',
        requires: ['platform:role:read'],
        type: MENU_TYPES.MENU,
        path: '/sys/role',
        component: 'PermRoles',
        icon: 'TeamOutlined',
        orderNum: 20,
        parentId: 'permission_management',
        exact: true,
        description: '系统角色管理',
      },
    ],
  },
  // 4. 文章管理系统
  {
    id: 'article_management',
    name: '文章管理',
    type: MENU_TYPES.MENU,
    icon: 'FileTextOutlined',
    orderNum: 30,
    parentId: null,
    description: '文章管理系统，包含分类管理和文章管理',
    children: [
      {
        id: 'category_management',
        name: '分类管理',
        requires: ['platform:content:read'],
        type: MENU_TYPES.MENU,
        path: '/articles/categories',
        component: 'CategoryManagement',
        icon: 'FolderOutlined',
        orderNum: 10,
        parentId: 'article_management',
        exact: true,
        description: '文章分类管理',
      },
      {
        id: 'all_articles',
        name: '全部文章',
        requires: ['platform:content:read'],
        type: MENU_TYPES.MENU,
        path: '/articles',
        component: 'ArticleManagement',
        icon: 'FileTextOutlined',
        orderNum: 20,
        parentId: 'article_management',
        exact: true,
        description: '统一文章管理入口',
      },
      {
        id: 'news_articles',
        name: '新闻管理',
        requires: ['platform:content:read'],
        type: MENU_TYPES.MENU,
        path: '/articles/news',
        component: 'NewsManagement',
        icon: 'NotificationOutlined',
        orderNum: 30,
        parentId: 'article_management',
        exact: true,
        description: '新闻文章管理',
      },
      {
        id: 'activity_articles',
        name: '活动管理',
        requires: ['platform:content:read'],
        type: MENU_TYPES.MENU,
        path: '/articles/activity',
        component: 'ActivityManagement',
        icon: 'CalendarOutlined',
        orderNum: 40,
        parentId: 'article_management',
        exact: true,
        description: '活动文章管理',
      },
      {
        id: 'article_create',
        name: '创建文章',
        requires: ['platform:content:read'],
        type: MENU_TYPES.MENU,
        path: '/articles/create',
        component: 'ArticleEditor',
        orderNum: 50,
        parentId: null,
        exact: true,
        displayNone: true,
        description: '创建新文章',
      },
      {
        id: 'article_edit',
        name: '编辑文章',
        requires: ['platform:content:read'],
        type: MENU_TYPES.MENU,
        path: '/articles/edit/:id',
        component: 'ArticleEditor',
        orderNum: 60,
        parentId: null,
        exact: true,
        displayNone: true,
        description: '编辑文章，支持动态文章ID',
      },
    ],
  },
  // 3. 内容管理
  // 表单管理(动态表单:定义/数据/智能生成)
  {
    id: 'form_management',
    name: '表单管理',
    requires: ['platform:form:read'],
    type: MENU_TYPES.MENU,
    path: '/form',
    component: 'FormManagement',
    icon: 'FormOutlined',
    orderNum: 40,
    parentId: null,
    exact: true,
    description: '动态表单定义与数据收集',
  },
  {
    id: 'data_collections',
    name: '数据集合',
    requires: ['platform:dictionary:read'],
    type: MENU_TYPES.MENU,
    path: '/data-collections',
    component: 'DataCollectionManagement',
    icon: 'DatabaseOutlined',
    orderNum: 50,
    parentId: null,
    exact: true,
    description: 'entity schema 驱动的数据增删改查(无代码地基)',
  },
  // 多语言管理:CMS 自己的文案键值存储,多语言能力唯一入口
  {
    id: 'i18n_management',
    name: '多语言管理',
    requires: ['platform:i18n:read'],
    type: MENU_TYPES.MENU,
    path: '/i18n',
    component: 'I18nManagement',
    icon: 'GlobalOutlined',
    orderNum: 60,
    parentId: null,
    exact: true,
    description: 'namespace/key 维度的多语言文案,支持 AI 补全缺失语言',
  },
  // 智能助理:agent-service(独立进程)的控制台,工具由业务服务在代码里注册
  {
    id: 'agent_console',
    name: '智能助理',
    requires: ['platform:agent:read'],
    type: MENU_TYPES.MENU,
    path: '/agent',
    component: 'AgentConsole',
    icon: 'RobotOutlined',
    orderNum: 70,
    parentId: null,
    exact: true,
    description: '给目标,Agent 自主调用平台工具完成任务;基座零业务,工具注册即能力',
  },
  // 服务状态:注册服务的探测面板 + outbox 事件流。清单在 services-registry 集合维护
  {
    id: 'service_ops',
    name: '服务状态',
    requires: ['platform:service:read'],
    type: MENU_TYPES.MENU,
    path: '/service-ops',
    component: 'ServiceOps',
    icon: 'CloudServerOutlined',
    orderNum: 80,
    parentId: null,
    exact: true,
    description: '各服务健康与轻量指标,事件流(agent.run.finished 等)',
  },
  // 服务目录动态入口的宿主:菜单项由目录生成(getDynamicServiceMenus),
  // 都指向这个固定参数化路由。public 指路由可达,权限在页内按目录 permCode 校验,
  // 真正的门在子应用自己的后端(introspect+hasPerm)
  {
    id: 'embed_app',
    name: '子应用',
    type: MENU_TYPES.MENU,
    path: '/embed/:serviceKey',
    component: 'EmbedApp',
    orderNum: 90,
    parentId: null,
    exact: true,
    public: true,
    hidden: true,
    description: '服务目录 embed 入口的通用宿主页',
  },
  // 公开填报页:免登录,不进菜单
  {
    id: 'form_fill',
    name: '表单填报',
    type: MENU_TYPES.MENU,
    path: '/f/:slug',
    component: 'FormFill',
    orderNum: 100,
    parentId: null,
    exact: true,
    public: true,
    hidden: true,
    description: '动态表单公开填报页',
  },
  {
    id: 'content_management',
    name: '内容管理',
    type: MENU_TYPES.MENU,
    icon: 'FileTextOutlined',
    orderNum: 110,
    parentId: null,
    description: '内容管理中心',
    children: [
      {
        id: 'document_management',
        name: '文案管理',
        requires: ['platform:document:read'],
        type: MENU_TYPES.MENU,
        path: '/document',
        component: 'DocumentManagement',
        icon: 'EditOutlined',
        orderNum: 10,
        parentId: 'content_management',
        exact: true,
        description: '文案编辑和管理',
        children: [
          // 文档编辑页面（固定路由，支持动态ID）
          {
            id: 'document_edit',
            name: '文档编辑',
            requires: ['platform:document:read'],
            type: MENU_TYPES.MENU,
            path: '/edit-doc/:id',
            component: 'DocumentEdit',
            orderNum: 10,
            parentId: null,
            exact: true,
            displayNone: true, // 不在菜单中显示，但路由始终存在
            description: '文档编辑页面，支持动态文档ID',
          },
        ],
      },
      {
        id: 'file_management',
        name: '文件管理',
        requires: ['platform:file:read'],
        type: MENU_TYPES.MENU,
        path: '/files',
        component: 'Files',
        icon: 'FolderOutlined',
        orderNum: 20,
        parentId: 'content_management',
        exact: true,
        description: '系统文件管理',
      },
      // 官网编辑器（放在文件管理下方）
      {
        id: 'document_preview_editor',
        name: '官网编辑器',
        requires: ['platform:document:read'],
        type: MENU_TYPES.MENU,
        path: '/document-preview-editor',
        component: 'DocumentPreviewEditor',
        icon: 'GlobalOutlined',
        orderNum: 30,
        parentId: 'content_management',
        exact: true,
        description: '官网编辑器，实时预览和编辑官网页面内容',
      },
      // 短链管理
      {
        id: 'content_short_link',
        name: '短链管理',
        requires: ['platform:short-link:read'],
        type: MENU_TYPES.MENU,
        path: '/content/short-link',
        component: 'ContentShortLink',
        icon: 'LinkOutlined',
        orderNum: 40,
        parentId: 'content_management',
        exact: true,
        description: '短链管理，支持多平台配置',
      },
    ],
  },
  // 5. 活动配置中心
  {
    id: 'activity_config_center',
    name: '活动配置中心',
    type: MENU_TYPES.MENU,
    icon: 'GiftOutlined',
    orderNum: 120,
    parentId: null,
    description: '活动配置中心，包含活动管理和奖励发放记录查看',
    children: [
      {
        id: 'activity_management',
        name: '活动管理',
        requires: ['platform:activity:read'],
        type: MENU_TYPES.MENU,
        path: '/biz/activity-center',
        component: 'ActivityCenter',
        icon: 'CalendarOutlined',
        orderNum: 10,
        parentId: 'activity_config_center',
        exact: true,
        description: '活动管理，支持创建、编辑、删除活动',
      },
      {
        id: 'reward_claim_record',
        name: '奖励发放记录',
        requires: ['platform:reward-claim:read'],
        type: MENU_TYPES.MENU,
        path: '/biz/reward-claim-record',
        component: 'RewardClaimRecord',
        icon: 'FileTextOutlined',
        orderNum: 20,
        parentId: 'activity_config_center',
        exact: true,
        description: '奖励发放记录查看，支持按用户、活动、状态筛选',
      },
    ],
  },

  // 6. 配置中心（动态文档菜单的父级）
  {
    id: 'config_center',
    name: '配置中心',
    requires: ['platform:contact:read'],
    type: MENU_TYPES.MENU,
    icon: 'SettingOutlined',
    orderNum: 130,
    parentId: null,
    description: '配置中心，包含动态文档管理',
    // 注意：这个菜单的子项会通过 getMenusFromDocument 动态生成
    isDynamic: true, // 标记为动态菜单
  },

  // 7. 业务数据
  {
    id: 'business_data',
    name: '业务数据',
    type: MENU_TYPES.MENU,
    icon: 'DatabaseOutlined',
    orderNum: 140,
    parentId: null,
    description: '业务数据管理模块',
    children: [
      {
        id: 'order_management',
        name: '订单管理',
        requires: ['platform:order:read'],
        type: MENU_TYPES.MENU,
        path: '/biz/order',
        component: 'OrderManagement',
        icon: 'ShoppingCartOutlined',
        orderNum: 10,
        parentId: 'business_data',
        exact: true,
        description: '订单查看和查询管理',
      },
      {
        id: 'appointment',
        name: '预约管理',
        requires: ['platform:appointment:read'],
        type: MENU_TYPES.MENU,
        path: '/biz/appointment',
        component: 'Appointment',
        icon: 'CalendarOutlined',
        orderNum: 20,
        parentId: 'business_data',
        exact: true,
        description: '预约记录管理，支持查看和导出',
      },
      // 合伙人计划、外部任务审核 两个静态路由已下线,改走 partner-service 的
      // 动态 embed 入口(左侧菜单"合伙人服务"),见 routes.js 顶部说明
    ],
  },

  // 9. 系统管理
  {
    id: 'system_management',
    name: '系统管理',
    type: MENU_TYPES.MENU,
    icon: 'SettingOutlined',
    orderNum: 150,
    parentId: null,
    description: '系统管理模块',
    children: [
      {
        id: 'operation_log',
        name: '操作日志',
        requires: ['platform:operation-log:read'],
        type: MENU_TYPES.MENU,
        path: '/sys/operation-log',
        component: 'OperationLog',
        icon: 'FileTextOutlined',
        orderNum: 10,
        parentId: 'system_management',
        exact: true,
        description: '系统操作日志查看和管理',
      },
      {
        id: 'database_backup',
        name: '数据库备份',
        requires: ['platform:backup:read'],
        type: MENU_TYPES.MENU,
        path: '/sys/database-backup',
        component: 'DatabaseBackup',
        icon: 'DatabaseOutlined',
        orderNum: 20,
        parentId: 'system_management',
        exact: true,
        description: '数据库备份管理，仅超级管理员可访问',
      },
      {
        id: 'dictionary_management',
        name: '字典管理',
        requires: ['platform:dictionary:read'],
        type: MENU_TYPES.MENU,
        path: '/sys/dictionary',
        component: 'DictionaryManagement',
        icon: 'DatabaseOutlined',
        orderNum: 30,
        parentId: 'system_management',
        exact: true,
        description: '字典数据管理',
      },
      {
        id: 'short_token',
        name: 'ShortToken',
        requires: ['platform:short-link:read'],
        type: MENU_TYPES.MENU,
        path: '/sys/short-token',
        component: 'ShortToken',
        icon: 'KeyOutlined',
        orderNum: 40,
        parentId: 'system_management',
        exact: true,
        description: 'ShortToken管理，管理所有来源的短链',
      },
      // 合伙人数据管理(刷新缓存/清空所有数据)已下线,这两个按钮和"合伙人
      // 计划"页工具栏里的是同一份逻辑,现在合并到 partner-service 的 embed
      // 页里(合伙人管理 tab 工具栏),不再单独占一个系统管理子页面
    ],
  },

  // 隐藏的字典数据管理页面（不在菜单中显示）
  {
    id: 'dictionary_data_management',
    name: '字典数据管理',
    requires: ['platform:dictionary:read'],
    type: MENU_TYPES.MENU,
    path: '/sys/dictionary/:collection',
    component: 'DictionaryDataManagement',
    orderNum: 160,
    parentId: null,
    exact: true,
    displayNone: true,
    description: '字典集合数据管理页面',
  },

  // 10. 帮助中心
  {
    id: 'help_center',
    name: '使用说明',
    type: MENU_TYPES.MENU,
    path: '/help',
    component: 'HelpPage',
    icon: 'QuestionCircleOutlined',
    orderNum: 170,
    parentId: null,
    exact: true,
    description: '系统使用说明和帮助文档',
    public: true, // 标记为公开页面，不需要登录
  },
  {
    id: 'setup_page',
    name: '系统安装',
    type: MENU_TYPES.MENU,
    path: '/setup',
    component: 'Setup',
    icon: 'SettingOutlined',
    orderNum: 180,
    parentId: null,
    exact: true,
    public: true, // 标记为公开页面，不需要登录
    // 安装页只在未初始化时由 App 强制跳转进入,不需要出现在侧边栏——
    // 已初始化的系统常年挂着"系统安装"只会吓人
    hidden: true,
    description: '系统安装和初始化页面',
  },

  // 隐藏页面（不在菜单中显示，但需要权限控制）
  {
    id: 'user_profile',
    name: '个人中心',
    public: true, // 只调 /changePassword,该接口挂在无 @Perm 的 @Controller() 上
    type: MENU_TYPES.MENU,
    path: '/sys/profile',
    component: 'UserProfile',
    orderNum: 190,
    parentId: null,
    exact: true,
    displayNone: true,
    description: '用户个人信息设置页面',
  },

  // 文章编辑页面（固定路由，支持创建和编辑）

  // 测试页面（开发环境）- Test component removed (was using table-engine)
  // {
  //   id: "test_page",
  //   name: "测试页面",
  //   code: "Test",
  //   type: MENU_TYPES.MENU,
  //   path: "/test",
  //   component: "Test",
  //   orderNum: 0,
  //   parentId: null,
  //   exact: true,
  //   displayNone: true,
  //   description: "开发测试页面"
  // }
];

/**
 * 获取扁平化的路由列表（仅静态路由）
 * @returns {Array} 扁平化的路由数组
 */
export function getFlatRoutes() {
  const flatRoutes = [];

  function flatten(routes, parentPath = '') {
    routes.forEach(route => {
      const routeItem = {
        ...route,
        fullPath: parentPath ? `${parentPath}.${route.id}` : route.id,
      };
      flatRoutes.push(routeItem);

      if (route.children && route.children.length > 0) {
        flatten(route.children, routeItem.fullPath);
      }
    });
  }

  flatten(SYSTEM_ROUTES);
  return flatRoutes;
}

/**
 * 获取扁平化的菜单列表（包含动态菜单项）
 * @returns {Promise<Array>} 扁平化的菜单数组
 */
export async function getFlatMenusWithDynamic() {
  const fullMenus = await getFullMenuConfig();
  const flatMenus = [];

  function flatten(menus, parentPath = '') {
    menus.forEach(menu => {
      const menuItem = {
        ...menu,
        fullPath: parentPath ? `${parentPath}.${menu.id}` : menu.id,
      };
      flatMenus.push(menuItem);

      if (menu.children && menu.children.length > 0) {
        flatten(menu.children, menuItem.fullPath);
      }
    });
  }

  flatten(fullMenus);
  return flatMenus;
}

/**
 * 根据类型获取路由
 * @param {number} type 路由类型
 * @returns {Array} 指定类型的路由数组
 */
export function getRoutesByType(type) {
  return getFlatRoutes().filter(route => route.type === type);
}

/**
 * 获取所有权限编码（仅静态路由）
 * @returns {Array} 权限编码数组
 */
export function getAllPermissionCodes() {
  return [...new Set(getFlatRoutes().flatMap(route => route.requires || []))];
}

/**
 * 获取所有权限编码（包含动态菜单项）
 * @returns {Promise<Array>} 权限编码数组
 */
export async function getAllPermissionCodesWithDynamic() {
  const flatMenus = await getFlatMenusWithDynamic();
  return [...new Set(flatMenus.flatMap(menu => menu.requires || []))];
}

/**
 * 获取有路径的路由（用于React Router）
 * 注意：现在只使用静态路由，动态文档通过固定的 /edit-doc/:id 路由处理
 * @param {Array} userPermissions 用户权限编码数组
 * @returns {Array} 路由配置数组
 */
export function getReactRoutes() {
  const flatRoutes = getFlatRoutes();

  // **全量注册**,不按权限过滤——访问控制交给 `<RequirePerm>` 守卫。
  // 以前是"没权限就不生成 <Route>",URL 于是落到 path="*" 吃 404:
  // 收藏的链接、别人发来的链接,点开都显示"页面不存在",既误导又没法自助排查。
  // 前端路由本来就不是安全边界(routes.js 编译进 bundle,谁都能读),
  // 真正的边界是后端 @Perm;既然藏与不藏的安全性都一样,就该按体验选。
  return flatRoutes
    .filter(route => route.path && route.component)
    .map(route => ({
      id: route.id,
      path: route.path,
      component: COMPONENT_MAP[route.component],
      exact: route.exact || false,
      name: route.name,
      requires: route.requires,
      public: route.public,
    }));
}

/**
 * 授权界面的数据源:每个可授予的**资源**,以及授权它能进哪些页面。
 *
 * 单位是资源(`platform:content`)而不是完整的码,因为三段码之后
 * "给不给"和"给到什么程度"是两个问题。界面上一个资源给三档:
 * 不给 / 只读(`ns:res:read`) / 读写(`ns:res:*`)。
 *
 * 为什么不按码平铺:页面的 `requires` 里只会出现 `:read`(进页面看东西
 * 不该要求写权限),照着平铺就只能授出只读码。而角色实际持有的是
 * `platform:content:*`——那些码在清单里一个都找不到,会被整片标成
 * "未对应任何页面"的孤儿,配置的人照着提示取消勾选就把写权限全删了。
 *
 * `pages` 由菜单的 `requires` **反查**得出,而不是另外维护一份清单——
 * 两份迟早会漂,而这正是这两期要根除的那类问题。
 *
 * 含动态菜单(embed 子应用、文档菜单),所以是 async:旧的授权界面直接读
 * `SYSTEM_ROUTES` 静态常量,子应用的码根本勾不到。
 *
 * 注意它**只覆盖"有页面的资源"**。后端还存在不挂任何页面的码(如
 * `platform:permission:*` 守着 /perm 下的接口),那些得由调用方补——
 * 完整的码字典要等落表,这里不假装自己是事实源。
 *
 * @returns {Promise<Array<{resource: string, pages: string[], dynamic: boolean}>>}
 */
/**
 * 不挂任何页面、但必须能被授权的资源。
 *
 * 这是上面那句「那些得由调用方补」的落地。它是个**过渡措施**:
 * 真正的解法是后端按权限目录(`@optimus/platform-permissions` + 子应用 manifest)
 * 返回汇总清单,见 `openspec/changes/subapp-manifest-registration` 的 9.1。
 * 那之前,这里少一条就意味着某个资源**在界面上根本配不出来**。
 *
 * `platform:permission` 就是活例子:它是「配权限」这个能力本身,
 * 没有对应页面,于是权限管理员这个角色一度只能靠改库产生。
 */
const PAGELESS_RESOURCES = [
  { resource: 'platform:permission', note: '给角色配置权限（无页面，只管接口）' },
];

export async function getGrantableCodes() {
  const menus = await getFullMenuConfig();
  const byCode = new Map();
  for (const r of PAGELESS_RESOURCES) {
    byCode.set(r.resource, { resource: r.resource, pages: [], dynamic: false, note: r.note });
  }

  const walk = (nodes) => {
    for (const node of nodes || []) {
      for (const code of node.requires || []) {
        // 取前两段作为资源。拿不到两段的(理论上不该有,CI 会拦)按原样兜底,
        // 免得一个畸形码把整份清单弄空
        const parts = String(code).split(':');
        const resource = parts.length >= 2 ? `${parts[0]}:${parts[1]}` : code;
        if (!byCode.has(resource)) byCode.set(resource, { resource, pages: [], dynamic: false });
        const entry = byCode.get(resource);
        if (node.path && node.name && !entry.pages.includes(node.name)) {
          entry.pages.push(node.name);
        }
        if (node.isDynamicMenu) entry.dynamic = true;
      }
      walk(node.children);
    }
  };
  walk(menus);

  return [...byCode.values()].sort((a, b) => a.resource.localeCompare(b.resource));
}

/**
 * 授权界面的三档语义。放在这里而不是组件里,是因为读写它的地方不止一处
 * (弹窗渲染、回填、保存、测试),各写一遍必然对不上。
 *
 * 只有 read/write 两个动作,所以"读写"直接授通配 `ns:res:*`——
 * 和种子里的形态一致,将来加了第三个动作也不用回来改数据。
 */
export const GRANT_LEVELS = { NONE: 'none', READ: 'read', FULL: 'full' };

/** 某资源在这串已持有的码下是哪一档 */
export function grantLevelOf(heldCodes = [], resource) {
  if (canAny(heldCodes, [`${resource}:write`])) return GRANT_LEVELS.FULL;
  if (canAny(heldCodes, [`${resource}:read`])) return GRANT_LEVELS.READ;
  return GRANT_LEVELS.NONE;
}

/** 一档对应要写进 op_sys_role_menu 的码(NONE 不产生任何码) */
export function codesForLevel(resource, level) {
  if (level === GRANT_LEVELS.FULL) return [`${resource}:*`];
  if (level === GRANT_LEVELS.READ) return [`${resource}:read`];
  return [];
}

/**
 * 守卫判据:这个用户能不能进这条路由。
 *
 * 抽成独立函数是为了让 `<RequirePerm>` 与一致性测试**用同一份判断**——
 * 两边各写一遍,迟早会漂(菜单与路由的判据已经漂过一次,见 canAny 的注释)。
 */
export function canAccessRoute(userPermissions = [], route) {
  if (!route) return false;
  return Boolean(route.public) || canAny(userPermissions, route.requires);
}

/**
 * 获取动态文档菜单项（仅用于菜单显示，不生成路由）
 * @returns {Promise<Array>} 动态文档菜单项数组
 */
/**
 * 动态菜单项的 `orderNum` 保留段起点。
 *
 * 静态项按文档顺序编号（每层 10 起、步长 10，顶层到 190），动态项一律落在
 * 这个段之上，于是「静态在前、动态追加在后」这件事由**字段本身**保证，
 * 而不再依赖 `getFullMenuConfig` 里的数组拼接顺序。
 *
 * 段内用 `BASE + index * 10` 保持接口返回的相对顺序：
 * - 服务目录条目的顺序是后端 `rows()` 按 `sortOrder ASC, id ASC` 排好的，
 *   `listEmbedEntries()` 只保序、**不把 sortOrder 带到响应里**，所以前端拿到的
 *   是"已经排好的数组"，只能保序不能重排
 * - 动态文档没有稳定顺序（原先拿 `parseInt(doc.id)` 当 orderNum，那是文档主键，
 *   跟展示顺序无关），保持接口顺序即可
 */
const DYNAMIC_ORDER_BASE = 10000;

export async function getDynamicDocumentMenus() {
  try {
    // 检查登录状态，未登录不请求
    const accessToken = storage("access-token");
    if (!accessToken) {
      console.warn('🔒 [Routes] 未登录，跳过获取动态文档菜单');
      return [];
    }

    const docResources = await getMenusFromDocument();
    
    // 检查响应是否成功
    if (!docResources?.success && docResources?.code === 401) {
      console.warn('🔒 [Routes] 获取文档菜单时认证失败，返回空菜单');
      return [];
    }
    
    const documentList = docResources?.data?.list || [];

    return documentList
      .filter(doc => Boolean(doc.description) && doc.showOnMenu) // 只显示有描述且开启菜单显示的文档
      .map((doc, i) => ({
        id: `doc_${doc.id}`,
        name: doc.description,
        requires: ['platform:contact:read'],
        type: MENU_TYPES.MENU,
        path: `/edit-doc/${doc.id}`, // 路径指向固定的动态路由
        icon: 'EditOutlined',
        orderNum: DYNAMIC_ORDER_BASE + i * 10,
        parentId: 'config_center',
        description: `编辑文档：${doc.description}`,
        isDynamicMenu: true, // 标记为动态菜单项
        docId: doc.id,
        docKey: doc.docKey,
      }));
  } catch (error) {
    console.error('❌ [Routes] 获取动态文档菜单失败:', error);
    return [];
  }
}

/**
 * 服务目录的动态入口菜单项(仅菜单显示,路由走固定的 /embed/:serviceKey 宿主)。
 * code 用条目自己的 permCode——getMenuTree 按用户权限过滤,没码的人看不见;
 * 条目没配 permCode 时缺省从紧,只有 ServiceOps 能看见
 *
 * 接口返回的是**树**(条目可用 parentKey 归组),这里递归映射成带 children 的菜单节点。
 * 渲染层(getMenuTree/ConstantSiderMenus)本来就支持任意层级,不需要改。
 *
 * 纯分组的父节点没有 embedUrl,因此不给 path——点它只展开子项,不跳转。
 * getMenuTree 末尾的过滤是 `menu.path || children.length > 0`,所以子项全被
 * 权限挡掉时,父节点会自己消失,不会留一个点不动的空壳
 */
export async function getDynamicServiceMenus() {
  try {
    if (!storage('access-token')) return [];
    const res = await serviceOpsApi.entries();
    const toMenu = (e, i, parentId = null) => {
      const children = (e.children || []).map((c, ci) => toMenu(c, ci, `svc_${e.key}`));
      return {
        id: `svc_${e.key}`,
        name: e.menuTitle || e.key,
        requires: [e.permCode || 'platform:service:read'],
        type: MENU_TYPES.MENU,
        ...(e.embedUrl ? { path: `/embed/${e.key}` } : {}),
        icon: e.menuIcon && Icons[e.menuIcon] ? e.menuIcon : 'AppstoreOutlined',
        // 保序，不重排：后端已按 sortOrder 排好且不把该字段带出来。
        // 原先这里写死 50，启用排序后所有服务条目会挤到静态项中间
        orderNum: DYNAMIC_ORDER_BASE + i * 10,
        parentId,
        isDynamicMenu: true,
        ...(children.length ? { children } : {}),
      };
    };
    return (res?.data || []).map((e, i) => toMenu(e, i));
  } catch (error) {
    // 目录接口打不通只影响动态入口,静态菜单照常
    console.warn('[Routes] 获取服务目录入口失败:', error?.message || error);
    return [];
  }
}

/**
 * 获取完整的菜单配置（包含动态文档菜单项与服务目录动态入口）
 * @returns {Promise<Array>} 完整的菜单配置数组
 */
export async function getFullMenuConfig() {
  const [dynamicDocMenus, dynamicServiceMenus] = await Promise.all([
    getDynamicDocumentMenus(),
    getDynamicServiceMenus(),
  ]);

  // 将动态文档菜单项**追加**到配置中心的子菜单。
  //
  // 原先是 `children: dynamicDocMenus` 直接覆盖:今天 config_center 恰好没有
  // 静态子菜单,所以看不出问题——谁哪天给它加一条,会被静默冲掉,而且不报错、
  // 不留痕,只是"我明明写了却看不见"。改成合并,并保持静态项在前
  // (静态是人手写的、有明确顺序;动态文档按 doc.id 排,顺序本就不稳定)。
  const menusWithDynamic = SYSTEM_ROUTES.map(route => {
    if (route.id === 'config_center') {
      return {
        ...route,
        children: [...(route.children || []), ...dynamicDocMenus],
      };
    }
    return route;
  });

  // 服务目录 embed 条目作为顶层菜单项追加
  return [...menusWithDynamic, ...dynamicServiceMenus];
}

/**
 * 判断用户是否满足一个节点的 `requires`——**任一命中即可**。
 *
 * 一个页面常聚合多种资源(工作台同时展示角色数与用户数),缺一块就整页不可见
 * 太严;缺的那块由页面自己降级。
 *
 * 两处容易写反、都会导致 fail-open:
 * - `requires` 为空/缺失 → **false**。"没声明要求"的语义必须是"无人可见",
 *   不是"无限制"
 * - 用户权限数组为空 → 也走同一条路返回 false。旧实现在这里有一条
 *   `if (!userPermissions.length) return true`,而 `getUserPermissions` 在接口
 *   失败时正是返回 `[]`——`/perm/user/codes` 一挂,所有人看到完整菜单
 *
 * @param {Array<string>} userPermissions 用户持有的权限码
 * @param {Array<string>} requires 节点声明依赖的接口码
 */
export function canAny(userPermissions = [], requires) {
  // 判定本身委托给 @optimus/permission —— 与 optimus-api 守卫、partner-service
  // 守卫用的是同一份实现。这行判断此前在四处各存一份,必然漂移(菜单与路由
  // 的判据就已经漂过一次,一边 fail-open 一边 fail-closed)。
  return permCanAny({ type: 'admin', codes: userPermissions }, requires);
}

/**
 * 获取菜单树结构（用于侧边栏渲染，包含动态文档菜单）
 * @param {Array} userPermissions 用户权限编码数组
 * @returns {Promise<Array>} 过滤后的菜单树
 */
export async function getMenuTree(userPermissions = []) {
  // 获取包含动态菜单项的完整配置
  const fullMenus = await getFullMenuConfig();

  // **后序**:先递归过滤子节点,再判断自己。这样"容器的可见性由子节点决定"
  // 是自然结果,不必像以前那样把层级数写死在条件里(旧实现只手工展开了两层,
  // 第三层的权限根本不看)。
  function filterMenus(menus) {
    return menus
      .map(menu => ({
        ...menu,
        icon: menu.icon ? React.createElement(Icons[menu.icon]) : null,
        children: menu.children ? filterMenus(menu.children) : undefined,
      }))
      .filter(menu => {
        // hidden 只是不进侧边栏,路由本身仍可达(如 /setup)
        if (menu.hidden) return false;
        if (menu.displayNone || menu.type !== MENU_TYPES.MENU) return false;

        // 自己够格,或者是容器且还剩下可见的子节点
        const self = menu.public || canAny(userPermissions, menu.requires);
        if (!self && !(menu.children && menu.children.length)) return false;

        // 容器没有 path,子项被挡光后留下就是个点不动的空壳
        return menu.path || menu?.children?.length > 0;
      })
      // 每层按 orderNum 升序。**必须是稳定排序**(ES2019 起 Array#sort 保证):
      // 同值时保持数组顺序,否则服务目录条目之间的相对顺序会乱——它们的顺序是
      // 后端排好的,前端只能保序
      //
      // 这个 sort 在今天是**恒等变换**:静态项的 orderNum 已按文档顺序重编号
      // (每层 10 起、步长 10),动态项在 DYNAMIC_ORDER_BASE 之上。加它的意义是
      // 让 `orderNum` 从此真的生效——此前这个字段被 19 个顶层节点认真填着,
      // 但整条渲染链上没有任何 sort,改它不会有任何反应
      .sort((a, b) => (a.orderNum ?? 0) - (b.orderNum ?? 0));
  }

  return filterMenus(fullMenus);
}

/**
 * 生成CASL权限规则（简化版本）
 * @param {Array} userPermissions 用户权限编码数组
 * @returns {Array} CASL权限规则
 */
export function generateCASLRules(userPermissions = []) {
  // 超级管理员拥有所有权限
  if (userPermissions.includes('*')) {
    return [{ action: 'manage', subject: 'all' }];
  }

  const rules = [];

  userPermissions.forEach(permission => {
    // 简化版本：所有权限都转换为read权限
    rules.push({
      action: 'read',
      subject: permission.toLowerCase(),
    });
  });

  return rules;
}

/**
 * 验证路由配置
 * @returns {Object} 验证结果
 */
export function validateRouteConfig() {
  const flatRoutes = getFlatRoutes();
  const errors = [];
  const warnings = [];

  // 检查ID唯一性
  const ids = flatRoutes.map(route => route.id);
  const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);
  if (duplicateIds.length > 0) {
    errors.push(`重复的路由ID: ${duplicateIds.join(', ')}`);
  }

  // 每个能进的页面都必须说清楚它要什么。
  // 以前这里查的是"权限码唯一"——换成 requires 之后码本来就该重复
  // (6 个文章页都要 ContentManagement),那条检查既没意义也会误报。
  // 真正该守的是这个:漏写 requires 且没标 public,守卫会拒绝所有人,
  // 表现为"这个页面谁都进不去",而且没有任何报错指向原因
  flatRoutes.forEach(route => {
    if (!route.path) return;
    if (route.public) return;
    if (!Array.isArray(route.requires) || route.requires.length === 0) {
      errors.push(`路由 ${route.id} 既没有 requires 也没标 public,将对所有人不可见`);
    }
  });

  // 检查路径唯一性
  const paths = flatRoutes.map(route => route.path).filter(Boolean);
  const duplicatePaths = paths.filter(
    (path, index) => paths.indexOf(path) !== index
  );
  if (duplicatePaths.length > 0) {
    errors.push(`重复的路由路径: ${duplicatePaths.join(', ')}`);
  }

  // 检查组件映射
  flatRoutes.forEach(route => {
    if (route.component && !COMPONENT_MAP[route.component]) {
      errors.push(
        `路由 ${route.id} 的组件 ${route.component} 未在 COMPONENT_MAP 中定义`
      );
    }
  });

  // 检查父子关系
  flatRoutes.forEach(route => {
    if (route.parentId && route.parentId !== null) {
      const parent = flatRoutes.find(r => r.id === route.parentId);
      if (!parent) {
        errors.push(`路由 ${route.id} 的父路由 ${route.parentId} 不存在`);
      }
    }
  });

  // orderNum 自检。这个字段曾经烂掉过一次——19 个顶层节点认真填着值,但渲染链上
  // 没有任何 sort,于是值可以随手写(出现过两个 44、两个 998、两个 0)也没人发现。
  // 现在它是权威字段,下面两条守住它别再退化:
  //
  // ① **同层重号**只是"由数组顺序兜着"的隐性歧义(稳定排序),不算错,所以记 warning。
  //    但同层重号的两项之间没法插东西,是编号该重排的信号
  // ② **静态项越过保留段**会破坏"静态在前、动态在后":动态项一律在
  //    DYNAMIC_ORDER_BASE 之上,静态项跨过去就会被服务菜单夹在中间。这条记 error
  const checkOrder = (nodes, scope) => {
    const seen = new Map();
    nodes.forEach(n => {
      if (typeof n.orderNum !== 'number') {
        warnings.push(`路由 ${n.id} 没有 orderNum,排序时按 0 处理(会排到同层最前)`);
        return;
      }
      if (n.orderNum >= DYNAMIC_ORDER_BASE) {
        errors.push(
          `路由 ${n.id} 的 orderNum(${n.orderNum}) 进了动态项保留段(>=${DYNAMIC_ORDER_BASE}),` +
            `会与服务目录/动态文档菜单交错`
        );
      }
      if (seen.has(n.orderNum)) {
        warnings.push(
          `${scope} 下 ${seen.get(n.orderNum)} 与 ${n.id} 的 orderNum 都是 ${n.orderNum},` +
            `相对顺序只由数组顺序决定`
        );
      } else {
        seen.set(n.orderNum, n.id);
      }
      if (n.children?.length) checkOrder(n.children, n.id);
    });
  };
  checkOrder(SYSTEM_ROUTES, '顶层');

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    totalRoutes: flatRoutes.length,
    routesByType: {
      menus: flatRoutes.filter(r => r.type === MENU_TYPES.MENU).length,
      tabs: flatRoutes.filter(r => r.type === MENU_TYPES.TAB).length,
      // buttons: 已移除按钮级别权限控制
    },
  };
}

// 导出默认配置
const routeConfig = {
  MENU_TYPES,
  COMPONENT_MAP,
  SYSTEM_ROUTES,
  getFlatRoutes,
  getFlatMenusWithDynamic,
  getRoutesByType,
  getAllPermissionCodes,
  getAllPermissionCodesWithDynamic,
  getGrantableCodes,
  getReactRoutes,
  canAny,
  canAccessRoute,
  getMenuTree,
  getDynamicDocumentMenus,
  getDynamicServiceMenus,
  getFullMenuConfig,
  // getButtonPermissions, // 已移除按钮权限功能
  generateCASLRules,
  validateRouteConfig,
};

export default routeConfig;
