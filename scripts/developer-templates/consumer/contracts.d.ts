import type { AuthClient } from '@mosaic-base/auth-sdk';
import type {} from '__MOSAIC_SDK_PACKAGE__';
declare module '@mosaic-base/shell/contracts'{interface SdkRegistry{'auth.client':Pick<AuthClient,'getUser'>}}
