# Tasks

## 1. Provider package

- [x] 1.1 Implement the shared TypeScript contract, bounded authenticated transport, and safe normalized errors.
- [x] 1.2 Implement Gitea and GitLab adapters and run the same fixture contract against both.
- [x] 1.3 Wire the package into the Core workspace and image build and record the implementation review.

## 2. Repository management in Core

- [x] 2.1 Add portable storage for connections, repositories, grants, key versions, and create receipts.
- [x] 2.2 Implement authorized connection, discovery, bind, create, metadata, revision reads, and unbind APIs.
- [x] 2.3 Implement durable read-only grant and revoke APIs, including key reconciliation and safe retry semantics.

## 3. Deployment and Admin

- [x] 3.1 Wire managed repository and exact target grant resolution into release sources and deployment.
- [x] 3.2 Add the Admin repository list and detail workflows, including operator visibility, grant status, and app references.

## 4. Supplier acceptance

- [x] 4.1 Run the shared repository and grant contract against real Gitea and a test namespace on GitLab.com.
- [x] 4.2 Verify the real Mosaic API and Coolify path first, then the Admin workflow against the same sources.
- [x] 4.3 Verify switching an existing Coolify application to a replacement key before enabling rotation.
