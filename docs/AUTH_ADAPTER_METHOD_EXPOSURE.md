# 供应商目录与项目登录暴露

## 两个目录

供应商方法目录由适配器提供，表示已观察的方式、范围、配置与执行支持。项目 `public-config` 表示该 Realm 实际可调用的已发布路径；两者不能混成一张清单。

- 插件用 listed 决定默认展示；Supabase 展示已开启方式及已保存路径，未配置项通过官方入口引导。
- 未部署执行支持的目录项不能发布；部分观察、网络失败或未知不自动证明上游关闭。
- 平台不按 Google 等名称构造能力，不把内部 driverKey 暴露给 SDK/UI。

## 唯一标识和展示

| 字段 | 含义 |
| --- | --- |
| methodKey | 当前供应商实例的目录键 |
| connectionKey | 平台稳定执行路径，SDK 精确调用使用它 |
| slug | 跨供应商通用的登录品牌/方式，用于展示，不是证明 |
| name/icon/logo | 适配器名称、本地图标 key 与可选安全图片 |
| mode | form / redirect / custom-ui；决定交互工具，不包含供应商名称 |

同一个 google slug 可以有多条不同 connectionKey，独立启停和发布。Binding 可覆盖名称及排序，不能重新解释身份源或把凭据发送到另一条路径。SDK 不可用时不回退。

## 发布与管理

发布管理维护 Realm Binding，固定哪些路径进入该项目 API/SDK。配置检查和部署执行准入是条件；试登录是可选开发验收。新发现不自动发布，发布到多个项目不复制供应商配置。

项目列表、来源发布摘要和 C 端目录使用同一平台绑定事实。已发布时显示项目数量/名称，主操作为管理发布；保存展示不重复创建/启用绑定，未改变内容不重复提交。

暂停不删除发布关系。取消发布停止该项目的新登录并保留既有会话；停止并结束会话是明确的撤销动作。删除来源需确认没有真实身份/账号/会话依赖。

输入型方法由现有 FormSchema/三模式协议实现；Supabase 邮箱密码和手机 OTP 已有 Driver，匿名 Runtime 仍未实现。交互与组件见 [三种模式](AUTH_LOGIN_MODES_DESIGN.md)、[UI 展示](AUTH_UI_PRESENTATION.md)，操作细节见 [后台配置](history/auth/designs/AUTH_ADMIN_CONFIGURATION_DESIGN.md)。
