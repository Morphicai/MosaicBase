# 旧后台主题错误处理

仅适用[optimus-ui](../../README.md)，不作为mosaic-admin的主题或组件规范。

[ThemeErrorBoundary](ThemeErrorBoundary.jsx)负责渲染异常边界，[ThemeProvider](ThemeProvider.jsx)与[校验工具](utils/validation.js)处理本包主题输入；变更时核对实际回退行为和[错误处理测试](__tests__/error-handling.test.js)。渲染错误边界不能替代异步API失败处理。

新后台的主题、中英文和控件约定见[当前界面指南](../../../../docs/public-build/ADMIN_UI_COMPONENT_AUDIT.md)。
