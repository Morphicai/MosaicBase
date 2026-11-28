## Decisions

- The HTML provides a real Portal login link. JavaScript enhances that link into a native dialog with standard Escape and focus handling. The dialog loads the login client on demand from the app's browser bootstrap.
- Get `auth.client` from Shell with same-origin credentials; pass it explicitly to AuthProvider and AuthPanel. Do not create a second login implementation in the blog.
- Confirm the real session with the SDK before refreshing the original article at the comment anchor. A full page redirect to an approved Auth provider preserves a safe local return path through Portal's documented callback.
- Dispose the Shell when the dialog closes. On SDK or network failure keep the Portal sign-in link available. Sign-out uses the same SDK and removes the comment form only after the server session is read back.
