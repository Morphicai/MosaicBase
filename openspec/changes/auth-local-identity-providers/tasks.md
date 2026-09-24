# Tasks

## 1. WeChat Drivers

- [x] 1.1 Implement WeChat web Driver with transaction state and server-side code exchange; verify AppSecret and upstream tokens are redacted.
- [x] 1.2 Implement WeChat mini Driver for wx.login code exchange; verify session_key never leaves auth-service and code replay is rejected.
- [x] 1.3 Implement unionid-preferred and Connection-scoped openid identity mapping; verify absent unionid never causes cross-app auto-merge.

## 2. Phone OTP

- [x] 2.1 Define SMS Sender contract and preserve a replaceable Fake Sender in this phase; verify no real SMS vendor is selected or called in tests.
- [ ] 2.1a Select/configure the first SMS vendor sandbox and add its contract conformance/E2E evidence (explicitly deferred by product decision).
- [ ] 2.2 Implement normalized/encrypted phone binding, hashed one-time OTP challenges and phone/IP/Realm limits; verify expiry, replay, brute-force and enumeration cases.
- [ ] 2.3 Implement phone linking/change and step-up policy hooks; verify external profile phone values cannot activate phone login.

## 3. Acceptance

- [ ] 3.1 Execute WeChat mock and SMS sandbox E2E plus audit-redaction tests; verify each login produces only a platform session.
