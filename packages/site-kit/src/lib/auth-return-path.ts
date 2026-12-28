/** Browser-local authentication intent must remain a path on this application. */
export function safeReturnPath(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return '/';
  try {
    const base = 'https://mosaic-return.invalid';
    const target = new URL(value, base);
    return target.origin === base ? target.pathname + target.search + target.hash : '/';
  } catch { return '/'; }
}

const RETURN_PATH_KEY = 'mosaic:auth:return-to';
const RETURN_REALM_KEY = 'mosaic:auth:realm';
const RETURN_APPLICATION_KEY = 'mosaic:auth:application';
const AUTH_SCOPE_KEY = /^[a-z][a-z0-9-]{0,63}$/;

export function readSiteAuthReturn() {
  const realm = window.sessionStorage.getItem(RETURN_REALM_KEY);
  const application = window.sessionStorage.getItem(RETURN_APPLICATION_KEY);
  return {
    path: safeReturnPath(window.sessionStorage.getItem(RETURN_PATH_KEY)),
    realm: realm && AUTH_SCOPE_KEY.test(realm) ? realm : undefined,
    application: application && AUTH_SCOPE_KEY.test(application) ? application : undefined,
  };
}

export function clearSiteAuthReturn() {
  window.sessionStorage.removeItem(RETURN_PATH_KEY);
  window.sessionStorage.removeItem(RETURN_REALM_KEY);
  window.sessionStorage.removeItem(RETURN_APPLICATION_KEY);
}

export function saveSiteAuthReturn(path: string, realm?: string, application?: string) {
  window.sessionStorage.setItem(RETURN_PATH_KEY, safeReturnPath(path));
  if (realm) window.sessionStorage.setItem(RETURN_REALM_KEY, realm);
  else window.sessionStorage.removeItem(RETURN_REALM_KEY);
  if (realm && application) window.sessionStorage.setItem(RETURN_APPLICATION_KEY, application);
  else window.sessionStorage.removeItem(RETURN_APPLICATION_KEY);
}

export function redirectSiteAuth(url: string, realm?: string, returnTo?: string, application?: string) {
  const { pathname, search, hash } = window.location;
  saveSiteAuthReturn(returnTo ?? pathname + search + hash, realm, application);
  window.location.assign(url);
}

export function siteSignInPath(path: string, realm?: string, application?: string) {
  const query = new URLSearchParams({ redirect: safeReturnPath(path) });
  if (realm) query.set('realm', realm);
  if (application) query.set('application', application);
  return '/auth?' + query;
}
