# Blog comment moderation Specification

## Purpose

Support signed-in readers commenting on deployed blog articles and allow authorized operators to moderate those comments in Mosaic Admin.

## Requirements

### Requirement: Published article comments

The blog SHALL accept a comment only from a verified Mosaic reader on a currently published article in the blog category, with a submission from the configured public origin.

#### Scenario: A reader submits for moderation

- **WHEN** a signed-in reader submits a valid comment on a published blog article
- **THEN** the application records it as pending under the stable article ID and verified reader identity
- **AND** pending and hidden comments are absent from the public page
- **AND** anonymous, cross-origin or invalid submissions do not create a comment

### Requirement: Embedded moderation

The blog SHALL expose comment moderation through a registered Mosaic Admin embed with separate read and write permissions, and keep comments in app-owned persistent storage.

#### Scenario: A moderator reviews a comment

- **WHEN** the delegated moderator approves, hides or deletes a comment using its current revision
- **THEN** the public article shows the comment only while it is approved
- **AND** a read-only operator cannot mutate comments and a direct request without the signed Gateway is denied
- **AND** a redeployment preserves the applied moderation state
