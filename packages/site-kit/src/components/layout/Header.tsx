'use client';

import { useSiteRuntime } from '../../platform/browser';
import { BRAND_NAME } from "@mosaic-base/brand";

import { useState, type ReactNode } from 'react';
import { useAuth } from '@mosaic-base/auth-ui';
import type { ResolvedSiteConfig } from '@mosaic-base/site-contract';
import { Logo } from '../Logo';
import AppLink from '../AppLink';
import { localHref } from '../../lib/locale';
import type { NavItem } from '../../lib/nav';
import { uiText } from '../../lib/ui-text';
import AuthDialog from './AuthDialog';
import LanguageSwitch from './LanguageSwitch';

/**
 * 页头。站点名取自当前公开配置;全局导航由注册数据驱动(见 `lib/nav.ts`),
 * 随业务启停联动,不再编译固定。
 * 界面文案与内容链接使用页面语言,与缺少站点译文时的品牌回退语言独立。
 * `site` 为 null 时仅保留默认图形,导航与登录入口照常。
 * 页内链接经 AppLink 分流(multi-zone 惯例):同应用目标走 next/link 客户端软导航,
 * 跨应用目标原生 <a> 整页加载——导航目标是注册表分发的页面命名空间,可能是另一个
 * 独立 Next 应用,next/link 的客户端路由跨应用无法提交。
 */
export default function Header({ site, language, nav = [], localizedRoutes = true, languageControl }: { site: ResolvedSiteConfig | null; language: string | undefined; nav?: NavItem[]; localizedRoutes?: boolean; languageControl?: ReactNode }) {
  const { enableAuth } = useSiteRuntime();
  const text = uiText(language);
  const to = (href: string) => !localizedRoutes ? href : href === '/docs'
    ? `/docs?locale=${language?.startsWith('zh') ? 'zh-CN' : 'en-US'}`
    : (language ? localHref(href, language) : href);
  const navigation = nav;
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [authDialogMode, setAuthDialogMode] = useState<'login' | 'register' | null>(null);
  const { client, state, config } = useAuth();
  const user = state.user;
  const isAuthenticated = state.status === 'authenticated';
  const isLoading = state.status === 'initializing';
  const canRegister = config?.methods.some(method => method.kind === 'password' && method.credentialRequest?.registrationEnabled) === true;

  const openAuthDialog = (mode: 'login' | 'register') => {
    enableAuth();
    setIsMenuOpen(false);
    setAuthDialogMode(mode);
  };

  const handleLogout = async () => {
    try {
      const result = await client?.signOut();
      if (result?.error) throw new Error(result.error.message);
    } catch (error) {
      console.error('Logout failed:', error);
    }
    setShowUserMenu(false);
  };

  // 用户头像组件
  const UserAvatar = ({ size = 'md' }: { size?: 'sm' | 'md' }) => {
    if (!user) return null;

    const sizeClasses = {
      sm: 'w-6 h-6 text-xs',
      md: 'w-8 h-8 text-sm'
    };

    if (user.avatar) {
      return (
        <img
          src={user.avatar}
          alt={user.nickname || user.username || user.email || 'user'}
          className={`${sizeClasses[size]} rounded-full object-cover`}
        />
      );
    }

    // 纯邮箱注册的用户 nickname/username 都是 null，兜底到邮箱前缀，
    // 否则这里 charAt 崩掉的是挂在根布局上的 Header——整站白屏
    const displayName = user.nickname || user.username || user.email?.split('@')[0] || user.phone || 'U';
    const initial = displayName.charAt(0).toUpperCase();
    return (
      <div className={`${sizeClasses[size]} bg-primary-100 dark:bg-primary-900 rounded-full flex items-center justify-center`}>
        <span className="text-primary-600 dark:text-primary-400 font-medium">
          {initial}
        </span>
      </div>
    );
  };

  return (
    <header
      className="sticky top-0 z-50 bg-white/90 dark:bg-slate-900/90 backdrop-blur-lg supports-[backdrop-filter]:bg-white/70 dark:supports-[backdrop-filter]:bg-slate-900/70 border-b border-gray-200/50 dark:border-slate-700/50"
    >
      <div className="max-w-7xl mx-auto px-6 sm:px-8 lg:px-12">
        <div className="flex justify-between items-center h-20">
          {/* Platform mark; a configured site logo takes precedence. */}
          <AppLink href={to('/')} aria-label={site?.name || BRAND_NAME} className="flex min-w-0 items-center gap-2 sm:gap-3 group">
            <div className="shrink-0 transition-transform group-hover:scale-105">
              {site?.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- 站点配置给的是任意已登记媒体的地址
                <img src={site.logoUrl} alt="" width={40} height={40} className="h-10 w-10 object-contain" />
              ) : (
                <Logo size={40} />
              )}
            </div>
            {site && (
              <span className="truncate text-lg sm:text-2xl font-bold text-black dark:text-white tracking-tight">
                {site.name}
              </span>
            )}
          </AppLink>

          {/* Desktop Navigation - 简洁导航栏 */}
          <nav className="hidden lg:flex items-center space-x-8">
            {navigation.map((link) => (
              <AppLink
                key={`${link.href}|${link.label}`}
                href={to(link.href)}
                className="text-sm font-medium text-slate-700 dark:text-slate-300 hover:text-black dark:hover:text-white transition-colors"
              >
                {link.label}
              </AppLink>
            ))}
          </nav>

          {/* Right Side Actions - 用户操作区 */}
          <div className="hidden lg:flex items-center space-x-4">
            {languageControl ?? (localizedRoutes && <LanguageSwitch languages={site?.enabledLanguages ?? []} label={text.language} />)}
            {isLoading ? (
              <div className="flex items-center space-x-2">
                <div className="animate-spin rounded-full h-5 w-5 border-2 border-gray-300 border-t-[#3576f6]"></div>
              </div>
            ) : isAuthenticated && user ? (
              <div className="relative">
                <button
                  onClick={() => setShowUserMenu(!showUserMenu)}
                  className="flex items-center space-x-2 px-4 py-2 rounded-full bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-slate-700 transition-colors"
                >
                  <UserAvatar />
                  <span className="font-medium text-black dark:text-white text-sm">
                    {user.nickname || user.username || user.email?.split('@')[0] || user.phone}
                  </span>
                </button>

                {showUserMenu && (
                  <>
                    <div
                      className="fixed inset-0 z-10"
                      onClick={() => setShowUserMenu(false)}
                    />
                    
                    <div className="absolute right-0 mt-2 w-56 bg-white dark:bg-slate-800 rounded-2xl shadow-xl border border-gray-200 dark:border-slate-700 z-20 overflow-hidden">
                      <div className="py-2">
                        <div className="px-4 py-3 border-b border-gray-200 dark:border-slate-700">
                          <div className="flex items-center space-x-3">
                            <UserAvatar size="sm" />
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold text-black dark:text-white truncate">
                                {user.nickname || user.username || user.email?.split('@')[0] || user.phone}
                              </p>
                              {user.email && (
                                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                  {user.email}
                                </p>
                              )}
                            </div>
                          </div>
                        </div>

                        <AppLink
                          href="/profile"
                          className="block px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-700/50 font-medium transition-colors"
                          onClick={() => setShowUserMenu(false)}
                        >
                          {text.profile}
                        </AppLink>

                        <AppLink
                          href="/profile"
                          className="block px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-700/50 font-medium transition-colors"
                          onClick={() => setShowUserMenu(false)}
                        >
                          {text.settings}
                        </AppLink>
                        
                        <div className="border-t border-gray-200 dark:border-slate-700 mt-2 pt-2">
                          <button
                            onClick={handleLogout}
                            className="block w-full text-left px-4 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 font-medium transition-colors"
                          >
                            {text.signOut}
                          </button>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="flex items-center space-x-3">
                <button type="button" onClick={() => openAuthDialog('login')} className="text-slate-700 dark:text-slate-300 hover:text-black dark:hover:text-white">
                  {text.signIn}
                </button>
                {canRegister && <button type="button" onClick={() => openAuthDialog('register')} className="bg-black dark:bg-white text-white dark:text-black hover:bg-gray-900 dark:hover:bg-gray-100 px-6 py-2 rounded-full font-semibold shadow-md hover:shadow-lg transition-all">
                  {text.signUp}
                </button>}
              </div>
            )}
          </div>

          {/* Mobile menu button */}
          <div className="lg:hidden flex items-center space-x-2">
            <button
              type="button"
              aria-label={isMenuOpen ? text.closeMenu : text.openMenu}
              aria-expanded={isMenuOpen}
              onClick={() => setIsMenuOpen(!isMenuOpen)}
              className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
            >
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                {isMenuOpen ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                )}
              </svg>
            </button>
          </div>
        </div>

        {/* Mobile Navigation - 移动端导航 */}
        {isMenuOpen && (
          <div className="lg:hidden py-6 border-t border-gray-200 dark:border-slate-700">
            <nav className="flex flex-col space-y-4">
              {navigation.map((link) => (
                <AppLink
                  key={`${link.href}|${link.label}`}
                  href={to(link.href)}
                  className="text-base font-medium text-slate-700 dark:text-slate-300 hover:text-black dark:hover:text-white transition-colors"
                  onClick={() => setIsMenuOpen(false)}
                >
                  {link.label}
                </AppLink>
              ))}
              {languageControl ?? (localizedRoutes && <LanguageSwitch
                languages={site?.enabledLanguages ?? []}
                label={text.language}
                onNavigate={() => setIsMenuOpen(false)}
              />)}

              {isLoading ? (
                <div className="pt-4 border-t border-gray-200 dark:border-slate-700">
                  <div className="flex items-center space-x-2">
                    <div className="animate-spin rounded-full h-5 w-5 border-2 border-gray-300 border-t-[#3576f6]"></div>
                    <span className="text-sm text-slate-600 dark:text-slate-400">{text.loading}</span>
                  </div>
                </div>
              ) : isAuthenticated && user ? (
                <div className="pt-4 border-t border-gray-200 dark:border-slate-700 space-y-4">
                  <div className="flex items-center space-x-3">
                    <UserAvatar size="sm" />
                    <div>
                      <div className="text-sm font-semibold text-black dark:text-white">
                        {user.nickname || user.username || user.email?.split('@')[0] || user.phone}
                      </div>
                      {user.email && (
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {user.email}
                        </div>
                      )}
                    </div>
                  </div>
                  <AppLink
                    href="/profile"
                    className="block text-base font-medium text-slate-700 dark:text-slate-300 hover:text-black dark:hover:text-white transition-colors"
                    onClick={() => setIsMenuOpen(false)}
                  >
                    {text.profile}
                  </AppLink>
                  <AppLink
                    href="/profile"
                    className="block text-base font-medium text-slate-700 dark:text-slate-300 hover:text-black dark:hover:text-white transition-colors"
                    onClick={() => setIsMenuOpen(false)}
                  >
                    {text.settings}
                  </AppLink>
                  <button
                    onClick={() => {
                      handleLogout();
                      setIsMenuOpen(false);
                    }}
                    className="block w-full text-left text-base font-medium text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 transition-colors"
                  >
                    {text.signOut}
                  </button>
                </div>
              ) : (
                <div className="pt-4 border-t border-gray-200 dark:border-slate-700 space-y-3">
                  <button type="button" className="block w-full text-center py-2" onClick={() => openAuthDialog('login')}>
                    {text.signIn}
                  </button>
                  {canRegister && <button type="button" className="block w-full text-center py-2 bg-black dark:bg-white text-white dark:text-black rounded-full font-semibold" onClick={() => openAuthDialog('register')}>
                    {text.signUp}
                  </button>}
                </div>
              )}
            </nav>
          </div>
        )}
      </div>
      {authDialogMode && <AuthDialog key={authDialogMode} mode={authDialogMode} language={language} onClose={() => setAuthDialogMode(null)} />}
    </header>
  );
}
