# Contributing to Mosaic Base

Read [the documentation index](docs/README.md), [current tasks](TASKS.md) and the applicable OpenSpec before changing behavior. Existing APIs are still in development: update repository callers, examples, tests and documentation together, and remove obsolete aliases rather than introducing compatibility layers for hypothetical consumers.

Use [application development](docs/APPLICATIONS.md) to extend an independent business application. Keep its data and migrations in that application, use SDK/HTTP contracts for platform capabilities, and preserve service identity and resource policies. Application UI uses official shadcn components in the app; there is no shared custom UI component package.

Use protected environment configuration as described in [ENVIRONMENT](docs/ENVIRONMENT.md). Never include passwords, tokens, private environment files, database files or session exports in commits, issues, screenshots or test artifacts. Verification that writes data must use explicitly scoped temporary data, not an existing deployment.

Run meaningful checks for the affected behavior, `pnpm check:docs`, `pnpm check:packages`, and `git diff --check`. Changes to the documentation checker also run `node --test scripts/check-docs.test.mjs`; the dependency-free documentation workflow checks Markdown and HTML links on pull requests. Report actual tests and limitations. Production Core builds and targeted tests do not prove that the existing whole-API TypeScript check is clean. Completed OpenSpecs synchronize current specifications and archive; current guides do not accumulate a work log. Follow [documentation governance](docs/DOCUMENTATION.md) and the separate [source/release checks](docs/RELEASING.md).

Submit focused changes with the concrete behavior and validation in the pull request. Confirm that you have the right to submit your contribution under the [MIT license](LICENSE); preserve notices for any third-party material. There is currently no additional CLA or mandatory DCO signing workflow. Do not report sensitive vulnerabilities or credentials in public issues; use the [security reporting instructions](SECURITY.md).
