import { defaultSiteConfig, resolveSiteConfig } from '@mosaic-base/site-contract';
import manifest from '../app/manifest';
import { getChromeSite } from '@mosaic-base/site-kit/server';

jest.mock('@mosaic-base/site-kit/server', () => ({ getChromeSite: jest.fn() }));

it('installs with the configured brand and a language-neutral start URL', async () => {
  const base = defaultSiteConfig('https://publisher.test');
  base.copy['zh-CN'].name = 'Publisher';
  base.logoUrl = '/publisher.svg';
  (getChromeSite as jest.Mock).mockResolvedValue(resolveSiteConfig(base, 'zh-CN'));
  expect(await manifest()).toMatchObject({ name: 'Publisher', short_name: 'Publisher', start_url: '/', icons: [{ src: '/publisher.svg' }] });
});

it('uses the platform identity when configuration is unavailable', async () => {
  (getChromeSite as jest.Mock).mockResolvedValue(null);
  expect(await manifest()).toMatchObject({ name: 'Mosaic Base', short_name: 'Mosaic' });
});
