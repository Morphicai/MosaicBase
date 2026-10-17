import type { Shell } from '@mosaic-base/shell/contracts';
import type {} from './contracts';

declare module '@mosaic-base/shell/contracts' {
  interface SdkRegistry { 'business.greeting': { greet(name: string): string } }
}
// Compile only: adding a consumer contract does not add a Shell implementation.
export async function verifyTypes(shell: Shell) {
  const messages = await shell.getSdk('i18n.messages');
  const dictionary: Record<string, string> = await messages.load('portal', 'en-US');
  // @ts-expect-error SDK interfaces reject arbitrary methods.
  messages.notAMethod();
  // @ts-expect-error Unknown capabilities require a consumer declaration.
  await shell.getSdk('unknown.capability');
  return (await shell.getSdk('business.greeting')).greet(dictionary.greeting);
}
