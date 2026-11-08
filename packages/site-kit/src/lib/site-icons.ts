import type { ComponentType } from 'react';
import {
  Boxes,
  Briefcase,
  Building2,
  Code2,
  CreditCard,
  Database,
  Edit3,
  FileText,
  Gauge,
  Key,
  Layout,
  Link2,
  Puzzle,
  Shield,
  Sparkles,
  Users,
  Workflow,
  Zap,
} from 'lucide-react';
import type { SiteIcon } from '@mosaic-base/site-contract';

type IconComponent = ComponentType<{ className?: string }>;

/**
 * 站点配置里的图标名 → 组件。
 *
 * 键类型取自契约的 `SiteIcon`：契约里新增图标而这里漏映射，编译就会报错，
 * 不会等到页面上才发现某个图标静默变成默认图标。
 */
const ICONS: Record<SiteIcon, IconComponent> = {
  Zap,
  Layout,
  FileText,
  Link2,
  Edit3,
  Users,
  Code2,
  Shield,
  Gauge,
  Database,
  Building2,
  Briefcase,
  Sparkles,
  Key,
  Workflow,
  Puzzle,
  Boxes,
  CreditCard,
};

/** 条目没有图标、或名字不认识（例如后端比前台新）时用的默认图标。 */
export const DEFAULT_SITE_ICON: IconComponent = Sparkles;

export function siteIcon(name: string | undefined | null): IconComponent {
  // 只认自有属性：`constructor`、`toString` 这类原型链上的名字不能被当成图标。
  return name && Object.prototype.hasOwnProperty.call(ICONS, name)
    ? ICONS[name as SiteIcon]
    : DEFAULT_SITE_ICON;
}
