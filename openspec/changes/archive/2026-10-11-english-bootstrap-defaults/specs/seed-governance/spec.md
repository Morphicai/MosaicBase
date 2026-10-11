## ADDED Requirements

### Requirement: English bootstrap labels and new-site language

New installations SHALL use English for platform-owned role labels, notes, default administrator display name, identity boundary labels and shipped service labels. The new site's default language SHALL be en-US while retaining zh-CN as an enabled language and a correctly labelled welcome-article translation. Changes SHALL NOT translate user-owned content or change identity/service identifiers, grants or credentials. Existing site configuration SHALL remain unchanged by the label upgrade.

#### Scenario: New installation
- **WHEN** an administrator initializes a fresh instance without supplying a display name
- **THEN** the generated administrator and system labels are English and the default public site language is en-US

#### Scenario: Existing system defaults
- **WHEN** an installed instance applies the English-label migration
- **THEN** only unchanged old default labels are updated, custom labels and site configuration remain intact, and running it again has no further effect

#### Scenario: Multilingual sample content
- **WHEN** a visitor opens the welcome article in English or Chinese
- **THEN** each language reads its own corresponding content, with no English body stored as a Chinese translation
