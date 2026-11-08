/**
 * UI 入口:站点 chrome(Header/Footer/语言切换)、动态内容组件与设计系统。
 * 组件各自保留 'use client' 边界,服务端组件可直接引用。
 * (Grid 家族经 components/layout 转出,这里只补主题系统,避免重复导出。)
 */
export * from './components';
export { ThemeProvider, useTheme, ThemeToggle, designTokens, generateCSSVariables, useBreakpoint } from './design-system';
export type { DesignTokens, Theme } from './design-system';
