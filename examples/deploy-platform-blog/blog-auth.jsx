import { createRoot } from 'react-dom/client';
import { AuthProvider, AuthPanel } from '@mosaic-base/auth-ui';
import { createBrowserLocaleHost, createModuleLoader, officialCapability, startShell } from '@mosaic-base/shell/bootstrap';

const appId = document.body.dataset.app;
const bootstrap = JSON.parse(document.body.dataset.mfBootstrap || 'null');
const authKey = bootstrap && officialCapability(bootstrap, 'mosaic.auth');
const localeKey = bootstrap && officialCapability(bootstrap, 'mosaic.locale');
const header = document.querySelector('body > header');
const main = document.querySelector('body > main');
const initialPicker = header.querySelector('[data-blog-locale]');
const initialLocale = initialPicker && JSON.parse(initialPicker.dataset.snapshot);
const localeHost = initialLocale && createBrowserLocaleHost(initialLocale);
const viewType = 'application/vnd.mosaic.blog+json';
const drafts = new Map();
let renderedLocale = initialLocale?.locale;

let loader;
async function openShell(realmKey) {
  loader ??= createModuleLoader({ target:'browser', timeoutMs:6500 });
  if (bootstrap?.appId !== appId || bootstrap.target !== 'browser') throw new Error('Blog Browser registry is unavailable');
  return startShell({ bootstrap, loader, host:{
    apiBaseUrl:new URL('/api', location.origin).href,
    httpPolicies:{[authKey]:{credentials:'same-origin'}},
    capabilityOptions:{[authKey]:{realmKey}, [localeKey]:localeHost},
  } });
}
async function session(realmKey) {
  const shell = await openShell(realmKey);
  try { return { shell, auth:await shell.getSdk(authKey) }; }
  catch (error) { await shell.dispose(); throw error; }
}

function parseFragment(markup) {
  const template = document.createElement('template');
  template.innerHTML = markup;
  return template.content;
}

async function updateView(locale) {
  const response = await fetch(location.pathname + location.search, {
    headers: { Accept: viewType }, credentials: 'same-origin', cache: 'no-store',
    redirect: 'error', signal: AbortSignal.timeout(12000),
  });
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== viewType) throw new Error('Invalid blog view');
  const data = await response.json();
  if (data?.locale !== locale || !['zh-CN', 'en-US'].includes(data.language) ||
      [data.title, data.header, data.main].some(value => typeof value !== 'string')) throw new Error('Invalid blog view');
  const nextHeader = parseFragment(data.header), nextMain = parseFragment(data.main);
  if (!nextHeader.querySelector('[data-blog-locale]')) throw new Error('Missing blog language control');

  const section = main.querySelector('#comments');
  const nextSection = nextMain.querySelector('#comments');
  if (section && (!nextSection?.dataset.articleId || !nextMain.querySelector('article'))) throw new Error('Incomplete article view');
  const editor = section?.querySelector('#comment-body');
  const active = document.activeElement;
  if (editor && section.dataset.articleId) drafts.set(section.dataset.articleId, editor.value);
  const nextEditor = nextSection?.querySelector('#comment-body');
  if (nextEditor) nextEditor.value = drafts.get(nextSection.dataset.articleId) ?? '';

  disposeComments();
  header.replaceChildren(nextHeader);
  main.replaceChildren(nextMain);
  document.documentElement.lang = data.language;
  document.title = data.title;
  renderedLocale = locale;
  bindPicker();
  disposeComments = bindComments();
  if (editor && active === editor && nextEditor && section.dataset.articleId === nextSection.dataset.articleId) {
    nextEditor.focus({ preventScroll: true });
    nextEditor.setSelectionRange(editor.selectionStart, editor.selectionEnd, editor.selectionDirection);
  } else if (header.contains(active) || !active?.isConnected || active === document.body) {
    header.querySelector('[data-blog-locale] summary')?.focus({ preventScroll: true });
  }
}

function bindPicker() {
  const picker = header.querySelector('[data-blog-locale]');
  if (!picker) return;
  const buttons = [...picker.querySelectorAll('button[data-locale]')];
  const message = picker.querySelector('[role=status]');
  const disable = disabled => buttons.forEach(button => { button.disabled = disabled; });
  for (const button of buttons) button.addEventListener('click', async () => {
    disable(true);
    message.textContent = picker.dataset.saving;
    const next = button.dataset.locale;
    let shell, saved = false;
    try {
      if (next !== localeHost.getLocale() || next === renderedLocale) {
        shell = await openShell();
        await (await shell.getSdk(localeKey)).setLocale(next);
      }
      saved = true;
      if (next !== renderedLocale) await updateView(next);
      else { message.textContent = ''; picker.querySelector('details').open = false; }
    } catch { message.textContent = saved ? picker.dataset.viewFailed : picker.dataset.saveFailed; }
    finally {
      await shell?.dispose().catch(() => {});
      disable(false);
      if (button.isConnected && document.activeElement === document.body) {
        const focus = picker.querySelector('details').open ? button : picker.querySelector('summary');
        focus.focus({preventScroll:true});
      }
    }
  });
  picker.hidden = false;
}

function refreshComments() {
  const next = new URL(location.href);
  next.searchParams.delete('comment');
  next.hash = 'comments';
  history.replaceState(history.state,'',next);
  location.reload();
}

function bindComments() {
  const section = main.querySelector('#comments');
  const dialog = section?.querySelector('dialog');
  const opener = section?.querySelector('[data-blog-login]');
  const logout = section?.querySelector('[data-blog-logout]');
  const status = section?.querySelector('[data-auth-status]');
  const realmKey = section?.dataset.realm;
  const labels = section ? JSON.parse(section.dataset.authLabels) : {};
  let disposeDialog = () => {};
  if (dialog && opener && typeof dialog.showModal === 'function') {
    const message = dialog.querySelector('[data-dialog-status]');
    const panel = dialog.querySelector('[data-auth-panel]');
    let generation = 0, activeShell, root;
    const say = text => { message.textContent = text; message.hidden = !text; };
    dialog.querySelector('[data-close-login]').addEventListener('click', () => dialog.close());
    disposeDialog = () => {
      generation++;
      root?.unmount();
      root = undefined;
      void activeShell?.dispose();
      activeShell = undefined;
    };
    dialog.addEventListener('close', () => {
      disposeDialog();
      opener.focus({preventScroll:true});
    });
    opener.addEventListener('click', async event => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (dialog.open) return;
      const attempt = ++generation;
      const current = () => dialog.open && generation === attempt;
      dialog.showModal();
      say(labels.loading);
      try {
        const {shell,auth} = await session(realmKey);
        if (!current()) { await shell.dispose(); return; }
        activeShell = shell;
        let confirming = false;
        const complete = async () => {
          if (confirming || !current()) return;
          confirming = true;
          say(labels.signingIn);
          try {
            const result = await auth.getUser();
            if (current() && !result.error && result.data.user) refreshComments();
            else if (current()) say(labels.dialogUnavailable);
          } catch { if (current()) say(labels.dialogUnavailable); }
          finally { confirming = false; }
        };
        root = createRoot(panel);
        say('');
        root.render(<AuthProvider realmKey={realmKey} client={auth}>
          <AuthPanel title={labels.dialog} appearance={{theme:'system',variant:'embedded'}}
            onSuccess={() => void complete()}
            onRedirect={url => {
              if (!current()) return;
              try {
                const target = new URL(url,location.origin);
                if (target.protocol !== 'https:' && !(target.protocol === 'http:' && target.origin === location.origin))
                  throw new Error('Unsupported sign-in redirect');
                // This is only a local return path, consumed by the Portal callback.
                sessionStorage.setItem('mosaic:auth:return-to',location.pathname + '#comments');
                location.assign(target.href);
              } catch { say(labels.dialogUnavailable); }
            }} />
        </AuthProvider>);
      } catch { if (current()) say(labels.dialogUnavailable); }
    });
  }

  if (logout && status) {
    logout.hidden = false;
    logout.addEventListener('click', async () => {
      let shell;
      logout.disabled = true;
      status.textContent = labels.signingOut;
      try {
        const opened = await session(realmKey);
        shell = opened.shell;
        const signedOut = await opened.auth.signOut();
        if (signedOut.error) throw new Error('Sign-out failed');
        const confirmed = await opened.auth.getUser();
        if (confirmed.error || confirmed.data.user) throw new Error('Session did not clear');
        refreshComments();
      } catch { status.textContent = labels.logoutFailed; }
      finally { await shell?.dispose(); logout.disabled = false; }
    });
  }
  return disposeDialog;
}

let disposeComments = bindComments();
bindPicker();
