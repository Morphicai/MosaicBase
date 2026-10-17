/** Compile-only consumer: actual SDK code still arrives via MF. */
import { createElement } from 'react';
import { ShellProvider, useSdk, type Shell } from './react/adapter.mjs';

declare const shell: Shell;
const messages = await shell.getSdk('i18n.messages');
const text: string = (await messages.load('zh-CN')).text;
// @ts-expect-error A registered contract does not expose arbitrary methods.
messages.notAMethod();
// @ts-expect-error Unknown capabilities require a consumer-side declaration.
shell.getSdk('unknown.capability');

declare module './react/adapter.mjs' {
  interface SdkRegistry { 'business.custom': { greet(name: string): string } }
}
function Consumer() {
  const sdk = useSdk('business.custom');
  return createElement('p', null, sdk.greet(text));
}
createElement(ShellProvider, { shell, capabilities: ['business.custom'] }, createElement(Consumer));
