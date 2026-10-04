# Proposal

## Why

登录 UI 当前使用字符模拟品牌 Logo，自定义登录与表单混在下拉选择器中，取消会显示错误。需要提供易识别的登录入口、完整自定义内容区域和应用可覆盖的外观，同时保持适配器拥有认证交互。

## What Changes

- 登录方式可携带安全的公开 Logo 描述；Auth UI 按应用覆盖、适配器图片、标准 slug 图标、通用图标解析。
- 输入方式使用顶部 Tab，form/custom-ui 在同一内容区域显示，redirect 以纯图标按钮放在下方；支持 Tab 切换和正常取消。
- 为自定义组件提供加载、加载失败、渲染异常与重试兜底，保留本地 React 注册机制及供应商自有步骤。
- 增加主题变量、card/embedded 外观和图标渲染覆盖，同步登录页、弹窗、示例、测试和文档。

## Capabilities

### New Capabilities

- `auth-ui-presentation`: 方式 Logo、方法选择、自定义组件展示和应用外观定制。

### Modified Capabilities

无。

## Impact

auth-provider-contract、Auth API 公开描述、auth-sdk 元数据类型、auth-ui、Next 登录调用方及验收脚本。新增静态品牌图标依赖；无身份模型、会话协议、数据库或供应商凭据修改。维持 form/redirect/custom-ui 和 SDK 平台中立边界。
