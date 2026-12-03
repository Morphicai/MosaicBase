# Proposal

## Why

The default site and deployed example blog save the shared visitor language correctly, but reload the browser document to display it.

## What Changes

Keep the document mounted, expose the existing subscription to React consumers, and update server-rendered content separately.

## Impact

The default site, the site-kit browser entry and the independent blog. The platform preference API, cookie, SDK contract, Gateway scopes and comment schema stay the same.
