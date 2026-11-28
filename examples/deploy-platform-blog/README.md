# Mosaic release blog

An independent Node application that uses the existing article editor and publishing workflow in
Mosaic Admin. It renders an article list and detail via the Shell-selected `content.articles` SDK.
Keep the category with code `mosaic-blog` as a dedicated leaf category. The app only reads articles;
it owns the comment database on its persistent volume. Its service identity is scoped to this deployment.

## Prepare a standalone Git release

Build or obtain the [developer kit](../../docs/DEVELOPER_KIT.md), then materialize the release outside
the platform workspace:

```sh
node scripts/build-developer-kit.mjs --out /tmp/blog-developer-kit
node examples/deploy-platform-blog/prepare-release.mjs /tmp/blog-developer-kit /tmp/mosaic-blog-release
cd /tmp/mosaic-blog-release
pnpm install --lockfile-only
```

Commit the generated source, lockfile and verified SDK archives to the app repository. Keep the
identity out of Git. Adjust the repository URL and local deployment domain in
`mosaic.app.yaml` if the Git or Coolify layout is different. The Docker build runs
`pnpm build:browser` to package the sign-in dialog from the developer kit's Auth UI and Shell.
The app selects the actual Auth client at runtime.

## Deploy and add the C-end entry

1. In **Applications & deployments**, select the private repository and its read-only Deploy Key,
   register the manifest and an API scope of `mosaic-blog`. Supply only the identity derived for
   `deploy-mosaic-blog-prod` via the environment's secret configuration. The example expects the
   same service identity for the Shell token and the Gateway signature; the local runtime uses the
   service-token master for both derivations. `MOSAIC_API_URL` must reach the Core from the container.
2. Grant the operator `deploy:prod:mosaic-blog`, trigger deployment and wait for healthy. The
   provider's `/healthz` works at this point. `/api/mosaic-blog/healthz` on the Portal is closed
   until an approver approves this deployment and its `shell-config:read` request.
3. Register the public Zone in **Services** as shown below. Both Zones target the same deployment
   service (`deploy-mosaic-blog-prod`); deployment owns that row's enabled state and URL.

   | Key and scope | Path pattern | Page target base path | Purpose |
   | --- | --- | --- | --- |
   | `mosaic-blog-public-pages` | `/blog/*` | `/blog` | Default site navigation, list and article details |
   | `mosaic-blog-pages` | `/:locale/blog/*` | Empty | Keep existing Chinese and English links |

4. In **MF & applications**, create application `mosaic-blog` with that managed service as owner.
   In both targets, select the Shell's `./runtime` and bind `platform.http`, `platform.locale`,
   and `auth.client` to the Shell's `./http` and `./locale` and the Auth bundle's `./sdk`.
   In Node, also bind `content.articles` and `i18n.messages` to the content bundle's
   `./articles` and `./sdk`. Use a kit with the locale host adapter and a content MF that exposes
   `content.articles.getById`. When adding the bindings
   to an existing application, keep its other settings and restart it so it reloads the mapping.
   Node manifest addresses must be reachable from the container and are kept out of the browser mapping.
5. Open `/blog` through the Portal. Configure Portal and the default site to read the internal
   Zone directory. Its refresh interval is one minute; the default site uses the concrete Zone
   for the Blog navigation link.

The app accepts public page requests only when the Gateway signs the expected page context.

Open the Blog language menu and choose a language to save it immediately. The picker uses the
same `platform.locale` preference as the rest of the site. The list
loads articles in the selected language. A detail address `/blog/:id` stays the same when the
reader switches languages: it shows the published peer using the article's actual translation
slug. If no peer is published, it shows the linked article and labels its actual language. If
the linked article is unpublished, the address returns 404. Explicit old links such as
`/zh-CN/blog/example` still select their named article; their comment controls follow the preference.

On neutral routes the browser requests that same address with
`Accept: application/vnd.mosaic.blog+json`. The signed page Gateway and the SSR renderer return
the localized header and main content using the saved preference. The browser updates the article,
comment list, and form together without reloading the document. Unsaved comment drafts stay in
memory by article ID. If content fails to load after saving, choose that language again to retry.

In Mosaic Admin's **Translations**, use plain-text keys such as `blog.title`, `blog.intro`,
`comments.heading`, and `comments.submit` in namespace `mosaic-blog`. The Node Shell reads them
through `i18n.messages`; missing strings use the bundled English or Chinese copy. The browser
picker saves through `platform.locale` independently of the login panel.
Opening the same HTML path directly on the provider returns `403`. Browse on the Portal instead.
If a blog namespace already exists on the instance, choose an unused one and update both route
configuration and the app's route handling.

## Publish an article

In **Articles**, create a draft in the blog category and choose its language. Saving it does not
make it visible. Publish a specific snapshot, then reload the blog in that language. A new draft
keeps the existing public version until published. [Content publishing](../../docs/CONTENT.md)
describes the same workflow and the underlying API.

## Review reader comments

Configure `BLOG_PUBLIC_ORIGIN` to the actual Portal origin and `BLOG_AUTH_REALM` to its login realm.
Use that same origin in the browser MF mapping. For this local example, set the Portal's
`MOSAIC_PORTAL_PUBLIC_URL` to `http://127.0.0.1:8086` so links using `localhost:8086` open on the
configured origin before readers sign in or submit a comment.
The article opens a native dialog with Mosaic's shared AuthPanel. The dialog reads the blog's
public Shell bootstrap and passes the selected `auth.client` into AuthProvider. Auth traffic uses
the Portal's same-origin API; the blog confirms the session before refreshing the comment form.
The ordinary Portal login link works as a fallback. Sign-out also goes through the SDK.

The form writes through the signed public API route. A successful submission returns to the same
public article page and shows a pending confirmation. Readers can see only approved comments.
Comments are plain text and belong to the displayed article's ID, so translations have separate
threads. They live at
`/data/comments.sqlite` on the `comments` deployment volume.

After the deployed service receives the `auth:introspect` grant through integration approval,
register the separately scoped service:

| Setting | Value for the local example |
| --- | --- |
| Key and scope | `mosaic-blog-comments` |
| Base URL | `http://mosaic-blog.127.0.0.1.sslip.io/manage/comments` |
| Entry | Embed; third party; title `博客评论` |
| Entry permission | `mosaic-blog-comments:comments:read` |
| Gateway admin target | service `deploy-mosaic-blog-prod`, base path `/manage/comments` |

Associate it with the blog in **MF & applications**. The service manifest declares the read and
write permissions for role assignment. Moderators need both read and
`mosaic-blog-comments:comments:write`; reviewers with read only can browse and filter the queue.
In **博客评论** (`/embed/mosaic-blog-comments`), approve to show a comment, hide to remove it
from public view, or confirm deletion to remove it permanently. The form and moderation entry
require the platform Gateway; the provider URL is not a supported browsing entry.

Run the store tests with `node --test examples/deploy-platform-blog/comments-store.test.mjs`.
