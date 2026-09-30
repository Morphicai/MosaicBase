# Remote credential provider example

Use standard OIDC for interactive federation. This example is only for credential validation that requires an independent service.

- Endpoint: `POST /credentials/complete`; no old `/assert` alias.
- Request: fixed platform `context` and selected credential `input`. It carries no Connection secrets or platform business Session.
- Caller authorization: existing service-token introspection, expected Auth service and audience. The provider must be registered with `identity:assert`.
- Result: `{ proof }`, an RS256 JWS containing the exact context and allowlisted identity; typ is `optimus-credential+jwt`, bound to issuer/service/audience/iat/exp/jti.
- Supplier holds its own private RSA key, publishes only its public JWKS. Platform config stores `remoteService`, `endpoint`, `issuer`, `jwksUrl`, optional `timeoutMs`; endpoint/JWKS origin must match the registered service.
- `consumeTransaction` is mandatory and atomic. Supply shared storage in multi-process deployments. Only after it succeeds does `assertIdentity` validate credentials and return the identity.
- Never log passwords/proofs/tokens, grant the supplier platform user write access or give it the platform Session signing key. Metadata `evidence.accessTokenType` describes a format and cannot carry an actual token.
- Node >=22.12; existing service identity keys are separate from this user-proof key. Key provisioning remains external/write-only.

Only the platform consumes the proof, resolves RCAM ownership and creates its own Session. OIDC services, including the Better Auth pilot, do not need these private endpoints.
