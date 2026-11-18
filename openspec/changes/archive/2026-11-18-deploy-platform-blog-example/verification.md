# Local blog acceptance

The blog uses the existing local Gitea, Coolify 4.7.3, Mosaic Core, Admin and Portal. The Gitea
repository is private and the deployment reads it with a repository Deploy Key. The reference
source is in [the workspace example](../../../../examples/deploy-platform-blog/README.md).

| Check | Local evidence |
| --- | --- |
| Real build and approval | Deployment #9 built but failed health checks because BusyBox resolved `localhost` over IPv6 while the process listened only on IPv4. #10 used a dual-stack listener and became healthy. The provider health endpoint returned 200 while the scoped Gateway endpoint returned 404. A deployment operator's approval request returned 403; the administrator approved #10, after which the Gateway endpoint returned 200. |
| Zone and service identity | The page Zone targets `deploy-mosaic-blog-prod`. The running blog loaded its own Shell bootstrap and selected the public article SDK via its approved grant. The provider rejected direct page requests and invalid Gateway context with 403. Portal served the same page with a signed page context. |
| Publishing | In the `mosaic-blog` category, article #3 was absent from the Portal listing and its detail was 404 before publication. Publishing made it visible. A new draft left the previous text public; publishing that snapshot updated the body without a deployment. English translation #4 rendered at its own URL. An article from another category returned 404 and public POST returned 405. |
| Persistence and lifecycle | Turning off the Zone returned 404 without stopping the healthy container. Re-enabling restored the page. Deployment #11 became healthy without re-approval and still served the published article. |
| Browser and final build | Edge followed the C-end homepage's Blog navigation to the Chinese list and detail, then opened the English list and detail, with no console errors. Deployment #12 (commit `ec60677ac4733d04ee7480337b72acb0386877a3`) fixed the cross-document transition and is the active healthy release. The authenticated Admin returned the deployable app, articles list and Chinese article editor. |

The app exposed two local integration gaps: the deployment parser rejected hyphens in existing
grant codes, and the experience Portal and bundled site build needed the current internal Zone
directory configuration. The parser now accepts `shell-config:read` and still rejects wildcards
and empty segments. Core build and 25 deployment parser/orchestration tests passed. Portal's
standalone experience build was regenerated with the current site SDK.
