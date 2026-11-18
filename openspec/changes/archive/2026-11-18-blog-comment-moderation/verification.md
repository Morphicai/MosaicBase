# Local blog comment acceptance

The existing private Gitea blog repo supplied commit `a602d1c9ec7086a5760554922a726d1d5926f639`
to Coolify 4.7.3 through Mosaic. Deployment #13 became healthy. The deployment operator could
not approve the newly requested `auth:introspect` grant (HTTP 403), so a Mosaic administrator
approved #13. The storefront and separate moderation registration both target the same managed
service. The moderation manifest exposed the application's comment permissions to the role system.

| Check | Observed result |
| --- | --- |
| Reader access | Edge followed the article's sign-in link, signed in through the real local Portal account, returned to the article and posted the form. The server returned 303 and the page confirmed the comment was pending. The anonymous page did not show it. |
| Access checks | Anonymous submission returned 401; a signed-in cross-origin submission returned 403. Direct provider access to the management API returned 403. The delegated read-only reviewer could view the queue, had no write controls, and received 403 when requesting approval through the Admin proxy. |
| Moderation | Edge loaded the opaque embedded frame. Approval exposed the comment on the article, hiding suppressed it, re-approval restored it, and a second comment was removed using the confirm-delete control. No browser page errors occurred. |
| Persistence and entry controls | Redeployment #14 of the same Git commit was healthy and the approved comment remained available both on the article and in the moderation API. Disabling the embed denied an existing delegation while public comments stayed available. The embed was re-enabled. |

Two focused SQLite store tests verified state and article isolation, stale revisions, reopen and
submission bounds. The runtime approval and comment persistence were proved against actual
services rather than the store test. No email provider was needed for the local reader. See the
[blog example](../../../../examples/deploy-platform-blog/README.md) for registration and replay.
