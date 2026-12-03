# Verification

- Compose built four runtime images. The Portal production inventory excluded Default Site. The Core image was refreshed with the corrected service baseline validation after the first upgrade attempt.
- Updated the existing initialized `mosaic-cms` project with the same mounted SQLite, media and identity volumes. All four containers reached healthy. Host port bindings stayed the same; Default Site port 8184 was available only on the Compose network.
- The catalog row changed from `http://portal:8086` (no explicit health path) to `http://default-site:8184/api/health`. Core's direct request returned HTTP 200 with the Default Site role. The registration revision advanced once; the existing administrator, article counts, and Default Site MF application revision and digest were preserved.
- Through Portal, the homepage, a compiled Next stylesheet and the Shell MF manifest returned HTTP 200. The private upstream did not appear in the homepage. An anonymous profile request redirected within the public Portal origin. P0 passed 9 of 9 checks with Setup already complete.
- Deployment configuration tests (26), Portal tests (9) and the focused Core tests (6) passed, along with port, workspace package and docs checks.
