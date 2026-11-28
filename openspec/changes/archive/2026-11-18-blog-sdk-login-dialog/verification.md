# Local SDK login acceptance

Mosaic deployment #15 became healthy on Coolify using private Git commit
`1fd645f9d9c79c218ec26a93745956a9dd03e7f0`. The standalone image compiled the dialog using
the locked developer kit's Auth UI and Shell packages. It loaded the Auth SDK from the registered
browser mapping at runtime. The preceding article and already approved comment remained available.

| Check | Observed result |
| --- | --- |
| Public artifacts | Edge loaded the blog's public Shell bootstrap, the browser Shell and Auth manifests and their assets. The app did not load login configuration until opening the dialog. |
| Password and session | The panel read published methods through the Auth SDK. A wrong password showed an error and did not enable commenting. The configured local reader signed in through the real begin/complete endpoints. The browser SDK confirmed the platform session and returned to the current article anchor. Token cookies were HttpOnly; the public session gave a stable `userId`, even though the account's public `username` was null. |
| Portal renewal and comment write | After removing only the access cookie, reloading the article renewed it through Portal. The same reader submitted a comment through the Gateway; the response redirected to the article, where the comment was pending and absent from public output. |
| Sign-out | The SDK logged the reader out; a fresh browser session read was anonymous, the form disappeared, and the comment endpoint returned HTTP 401. |
| Fallback | An injected bootstrap 503 left the full sign-in link visible. Escape closed the dialog and returned focus. Reopening after recovery worked; with JavaScript disabled the original link went to the Portal login page. |

The Auth SDK's 33 tests, AuthUI's 12 render checks and both blog comment store tests passed.
The browser path had no uncaught page errors. The shared Auth UI exports a panel rather than a
generic dialog; the app owns presentation and focus. The default panel's field labels are still
English when the app supplies a Chinese heading. This replay did not use a live SSO, SMS, or
verification code provider. See the [deployed app guide](../../../../examples/deploy-platform-blog/README.md).
