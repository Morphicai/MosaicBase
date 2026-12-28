import { DropdownMenu } from 'radix-ui';
import { Check, ChevronDown, Languages, Monitor, Moon, Sun } from 'lucide-react';
import type { PublicSiteCopy } from '@mosaic-base/site-contract';
import { nativeLanguageName } from '../../lib/locale';
import { useTheme, type Theme } from '../../design-system/ThemeProvider';
import { SiteButton as Button, menuContentClass, menuItemClass } from './SiteButton';
import { SiteText } from './SiteText';

export function SiteLanguage({ locale, locales, disabled, onSelect, copy }: {
  locale: string;
  locales: readonly string[];
  disabled?: boolean;
  onSelect: (language: string) => void;
  copy: PublicSiteCopy;
}) {
  if (locales.length < 2) return null;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button type="button" variant="ghost" data-testid="site-language-trigger"
          className="h-9 gap-1.5 rounded-full px-2 sm:px-3" aria-label={`${copy['site.language']}: ${nativeLanguageName(locale)}`}
          disabled={disabled}>
          <Languages />
          <span className="hidden sm:inline">{nativeLanguageName(locale)}</span>
          <ChevronDown className="hidden text-muted-foreground sm:block" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={8} className={menuContentClass}>
          <DropdownMenu.Label className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">{copy['site.language']}</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={locale}>
            {locales.map(option => (
              <DropdownMenu.RadioItem key={option} lang={option} value={option} className={menuItemClass} onSelect={() => void onSelect(option)}>
                <span className="w-4 shrink-0"><DropdownMenu.ItemIndicator><Check /></DropdownMenu.ItemIndicator></span>
                {nativeLanguageName(option)}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

const themeChoices = [
  { value: 'auto', label: 'site.themeSystem', Icon: Monitor },
  { value: 'light', label: 'site.themeLight', Icon: Sun },
  { value: 'dark', label: 'site.themeDark', Icon: Moon },
] as const;

export function SiteAppearance({ copy }: { copy: PublicSiteCopy }) {
  const { theme, setTheme } = useTheme();
  const { Icon } = themeChoices.find(option => option.value === theme) ?? themeChoices[0];
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild>
      <Button type="button" variant="ghost" className="size-9 rounded-full px-0" aria-label={copy['site.appearance']}><Icon aria-hidden="true" /></Button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content align="end" sideOffset={8} className={menuContentClass}>
        <DropdownMenu.RadioGroup value={theme} onValueChange={value => setTheme(value as Theme)}>
          {themeChoices.map(({ value, label, Icon: OptionIcon }) => <DropdownMenu.RadioItem key={value} value={value} className={menuItemClass}>
            <OptionIcon aria-hidden="true" />
            <SiteText copy={copy} label={label} />
            <DropdownMenu.ItemIndicator className="ms-auto"><Check aria-hidden="true" /></DropdownMenu.ItemIndicator>
          </DropdownMenu.RadioItem>)}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
