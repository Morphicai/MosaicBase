# Remote Provider sample

This package is a minimal, framework-neutral microservice adapter for a developer's private
identity system. It receives `POST /assert` from Auth, verifies that the caller is the configured
Auth service via internal service-token introspection, calls only the developer-supplied
`assertIdentity` function, then returns a `VerifiedExternalIdentity` and a service-token assertion.

Required production properties:

- Register this service in the platform service directory and explicitly grant `identity:assert`.
- Configure an HTTPS endpoint in the `remote-provider` Connection. Never put connection secrets in
  the remote service request; Auth sends only public configuration, transaction ID and user proof.
- Set `OPTIMUS_SERVICE_KEY`, `SERVICE_IDENTITY_SECRET`, and the platform internal API base URL in the
  remote deployment. Do not give it the platform client-JWT signing secret.
- Ensure `assertIdentity` validates its private proof, enforces its own replay protection, and returns
  only `connectionId`, issuer, subject, authentication time, evidence and allowlisted profile fields.
- Do not log raw proofs, upstream tokens, callback codes, AppSecrets, `session_key`, or platform
  cookies. Return generic failures.

The package deliberately cannot create a platform session: only Auth receives the returned identity
and decides whether to map it to a `ClientUser` and issue a platform Cookie session.
