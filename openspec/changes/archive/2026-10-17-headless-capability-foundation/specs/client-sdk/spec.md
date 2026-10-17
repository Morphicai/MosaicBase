# Client SDK MF delivery delta

## MODIFIED Requirements

### Requirement: SDK 抽包
平台业务SDK SHALL 按领域保持独立契约和实现，并统一通过Shell选定的MF向业务方交付运行时代码。http/storage SHALL 从宿主显式注入；认证 SHALL 保持独立领域，不由业务SDK强制初始化。内部workspace包可组织源码与类型，但 SHALL 不形成绕过当前应用MF映射的对外运行SDK入口或旧装配委托。能力实现 SHALL 不依赖React/Next页面或读取其他请求身份。

#### Scenario: 分离后的业务消费
- **WHEN** 应用分别请求业务与认证能力
- **THEN** Shell取得各自选定MF，非认证业务用注入http工作，Auth按平台协议查询和交接

#### Scenario: 多实例隔离
- **WHEN** 同一页面或服务端存在不同应用/请求客户端
- **THEN** 请求配置、身份与storage范围按实例隔离，模块不保存全局当前用户或决定业务登录跳转

#### Scenario: 依赖方向
- **WHEN** 检查产物与消费入口
- **THEN** 实现代码由MF交付，领域SDK消费宿主契约，不将默认Auth/http/storage另一份实现暗中打包到业务入口

## ADDED Requirements

### Requirement: 认证MF保持平台会话与身份通知
Auth MF SHALL 复用当前平台登录/身份/续期/退出协议，向宿主提供适用状态与失效通知；Auth UI使用被选定实例而不创建默认副本。身份变化 SHALL 触发当前应用上下文重建，退出 SHALL 使受保护API拒绝后续操作；跨标签页通知 SHALL 仅传播失效信号，不传播凭据或用本地状态代替后端验证。

#### Scenario: 两标签页退出
- **WHEN** 同一用户在一个标签页退出，另一标签页收到失效通知并重新校验
- **THEN** 两页不再展示旧认证身份，旧上下文按约定释放，保留旧页面不能继续受保护写入

#### Scenario: SSR续期交接
- **WHEN** 用户SSR请求需要续期且可写响应边界执行成功
- **THEN** 更新后的Cookie交给本次浏览器响应，不进入公开数据或其他请求，后续用户读取获得正确身份
