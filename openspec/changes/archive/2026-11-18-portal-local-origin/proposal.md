## Why

The local blog rendered at both loopback hosts, but its registered browser SDK and comment
writes expected one origin. Opening the other host left the login dialog unable to load its
form and caused comment submission to return `SAME_ORIGIN_REQUIRED`.

## What Changes

Use the configured local Portal origin for page navigation and keep the existing SDK and
write policies. The behavior is recorded directly in the
[client application host spec](../../../specs/client-application-host/spec.md).
