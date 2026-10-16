# 旧后台维护约定

仅适用[optimus-ui保留代码](../README.md)。Mosaic默认后台的开发入口见[mosaic-admin](../../mosaic-admin/README.md)与[界面约定](../../../docs/public-build/ADMIN_UI_COMPONENT_AUDIT.md)。

## 定位和修改

先从src/constants的路由/菜单和实际页面调用方确定范围。旧Ant Design组件与token存储方式不作为新后台实现模板；按钮权限复用@mosaic-base/permission匹配与现有PermButton，菜单显隐不能代替服务端鉴权。

## 验证

本包测试脚本以[package.json](../package.json)为准。交互定位优先使用可访问角色和稳定名称，必要时使用已有data-testid；修改标识要同步相关测试。用实际用户任务检查成功、拒绝、空状态、错误与会话失效，而不是只确认元素存在。

测试账号由当前Setup或明确的隔离夹具创建，不存在供所有安装通用的默认账号。验证码和测试绕过由实际后端配置控制，不能依据NODE_ENV推断任意输入可登录，也不能把测试开关带入生产。

配置与秘密按[环境指南](../../../docs/ENVIRONMENT.md)处理；验收写入使用独立临时数据，不复用运营站点。生产发布、许可证和实际支持矩阵统一按[发布指南](../../../docs/RELEASING.md)核对。
