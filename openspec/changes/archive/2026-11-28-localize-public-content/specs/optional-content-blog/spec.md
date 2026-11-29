## ADDED Requirements

### Requirement: 初始分类和公开界面支持多语言

Setup SHALL seed the editable starter categories with English and Simplified Chinese names and descriptions. Category editing SHALL support translations in enabled site languages. Public category cards, category pages and article labels SHALL select the viewer's language, followed by the site default and English where available. One category keeps one identity and URL.

#### Scenario: Fresh Setup and operator-added language

- **WHEN** an operator finishes Setup and enables Content, then adds a language and edits a category translation in the admin console
- **THEN** the starter categories include editable bilingual values, and subsequent public requests use the new translation on the directory, category page and article label with no rebuild
- **AND** a locale change on a public content page keeps the URL and document
