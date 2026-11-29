'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { designTokens, generateCSSVariables, type DesignTokens } from './tokens';

export type Theme = 'light' | 'dark' | 'auto';

interface ThemeContextType {
  theme: Theme;
  resolvedTheme: 'light' | 'dark';
  tokens: DesignTokens;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

interface ThemeProviderProps {
  children: React.ReactNode;
  defaultTheme?: Theme;
  storageKey?: string;
}

// 亮/暗两套语义变量。与 :root/.dark 的 CSS 静态值职责不同:JS 应用的是运行时
// 主题真值(首屏脚本与下面的应用 effect 共用同一份,保证 hydration 前后一致)。
const THEME_CSS_VARS: Record<'light' | 'dark', Record<string, string>> = {
  light: {
    '--background': '#ffffff',
    '--foreground': '#171717',
    '--muted': '#f5f5f5',
    '--muted-foreground': '#616161',
    '--border': '#e5e5e5',
    '--input': '#ffffff',
    '--card': '#ffffff',
    '--card-foreground': '#171717',
    '--popover': '#ffffff',
    '--popover-foreground': '#171717',
  },
  dark: {
    '--background': '#0a0a0a',
    '--foreground': '#ededed',
    '--muted': '#262626',
    '--muted-foreground': '#a3a3a3',
    '--border': '#404040',
    '--input': '#262626',
    '--card': '#171717',
    '--card-foreground': '#ededed',
    '--popover': '#171717',
    '--popover-foreground': '#ededed',
  },
};

function themeCssVars(resolved: 'light' | 'dark'): Record<string, string> {
  return { ...generateCSSVariables(designTokens), ...THEME_CSS_VARS[resolved] };
}

// 绘制前主题初始化脚本:在首帧之前根据 localStorage/系统偏好确定主题,
// 等价于 hydration 后的应用 effect。没有它,去掉防闪烁包裹层会引入
// "静态变量底色 -> JS 变量"的颜色跳变;有了它,SSR 内容可以立即可见,
// 跨文档视图过渡捕获到的新快照也包含真实内容(而不是空白页)。
function buildThemeInitScript(storageKey: string, defaultTheme: Theme): string {
  const vars = JSON.stringify({ light: themeCssVars('light'), dark: themeCssVars('dark') });
  return (
    '(function(){try{' +
    `var k=${JSON.stringify(storageKey)},d=${JSON.stringify(defaultTheme)};` +
    'var t=localStorage.getItem(k);' +
    "if(t!=='light'&&t!=='dark'&&t!=='auto')t=d;" +
    "var r=t==='auto'?(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):t;" +
    'var root=document.documentElement;' +
    "root.classList.remove('light','dark');root.classList.add(r);" +
    `var v=${vars}[r];` +
    'for(var p in v){root.style.setProperty(p,v[p]);}' +
    '}catch(e){}})();'
  );
}

export function ThemeProvider({
  children,
  defaultTheme = 'auto',
  storageKey = 'mosaic-theme',
}: ThemeProviderProps) {
  const [theme, setThemeState] = useState<Theme>(defaultTheme);
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('light');
  const [mounted, setMounted] = useState(false);
  const themeInitScript = buildThemeInitScript(storageKey, defaultTheme);

  // 从 localStorage 读取主题设置
  useEffect(() => {
    try {
      const stored = localStorage.getItem(storageKey) as Theme;
      if (stored && ['light', 'dark', 'auto'].includes(stored)) {
        setThemeState(stored);
      }
    } catch (error) {
      console.warn('Failed to read theme from localStorage:', error);
    }
    setMounted(true);
  }, [storageKey]);

  // 解析实际主题（处理 auto 模式）
  useEffect(() => {
    const resolveTheme = () => {
      if (theme === 'auto') {
        return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      }
      return theme;
    };

    const resolved = resolveTheme();
    setResolvedTheme(resolved);

    // 监听系统主题变化
    if (theme === 'auto') {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const handleChange = (e: MediaQueryListEvent) => {
        setResolvedTheme(e.matches ? 'dark' : 'light');
      };

      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }
  }, [theme]);

  // 应用主题到 DOM(与首屏脚本共用 THEME_CSS_VARS;主题切换时由此更新)
  useEffect(() => {
    if (!mounted) return;

    const root = document.documentElement;

    // 移除之前的主题类
    root.classList.remove('light', 'dark');

    // 添加当前主题类
    root.classList.add(resolvedTheme);

    // 应用设计令牌与语义变量(首屏脚本已设置过一次,这里幂等重放并覆盖)
    Object.entries(themeCssVars(resolvedTheme)).forEach(([property, value]) => {
      root.style.setProperty(property, value);
    });
  }, [resolvedTheme, mounted]);

  const setTheme = (newTheme: Theme) => {
    setThemeState(newTheme);
    try {
      localStorage.setItem(storageKey, newTheme);
    } catch (error) {
      console.warn('Failed to save theme to localStorage:', error);
    }
  };

  const toggleTheme = () => {
    if (theme === 'auto') {
      setTheme('light');
    } else if (theme === 'light') {
      setTheme('dark');
    } else {
      setTheme('light');
    }
  };

  const contextValue: ThemeContextType = {
    theme,
    resolvedTheme,
    tokens: designTokens,
    setTheme,
    toggleTheme,
  };

  // 主题在首屏脚本里确定,内容不再需要防闪烁包裹层——SSR 输出即最终可见形态。
  // (包裹层 visibility:hidden 会让跨文档视图过渡捕获的新快照变成空白页。)
  return (
    <ThemeContext.Provider value={contextValue}>
      {/* 阻塞首绘的主题初始化:等价于 hydration 后的应用 effect,保证前后一致 */}
      <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}

// 主题切换按钮组件
export function ThemeToggle({ className = '' }: { className?: string }) {
  const { theme, resolvedTheme, toggleTheme } = useTheme();

  return (
    <button
      onClick={toggleTheme}
      className={`
        inline-flex items-center justify-center rounded-md p-2
        text-sm font-medium transition-colors
        hover:bg-gray-100 dark:hover:bg-gray-800
        focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2
        ${className}
      `}
      aria-label="切换主题"
      title={`当前主题: ${theme === 'auto' ? `自动 (${resolvedTheme})` : theme}`}
    >
      {resolvedTheme === 'dark' ? (
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z"
          />
        </svg>
      ) : (
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z"
          />
        </svg>
      )}
    </button>
  );
}
