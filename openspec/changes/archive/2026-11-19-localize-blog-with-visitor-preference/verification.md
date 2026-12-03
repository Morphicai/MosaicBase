# Verification

- Article SDK language and failure tests: 12 passed. Blog comment storage tests: 2 passed.
- Standalone acceptance: 11 passed, 10 unrelated optional checks skipped. A temporary Core, Portal and independently installed blog verified both scopes, the language preference, different translation slugs, original-language fallback, escaped translation text, SDK sign-in, comment submission and moderation per article.
- The release image built successfully. Local Mosaic deployment `#18` built Gitea commit `d0977fc` through Coolify, reached healthy status, and retained the existing comments volume and eight approved comments. The first build, `#17`, had omitted the routing file from the Docker build context; the deployed commit includes the corrected allowlist.
- On the existing experience origin, HTTP verification covered browser language detection, cookie priority, neutral and legacy URLs, and anonymous comment denial. The browser verified home navigation, switching a translated article at the same URL, persistence across reload, SDK login and correct form destinations in both languages.
