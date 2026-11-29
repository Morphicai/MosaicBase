## Context

The shared site layout reads enabled service entries. Articles already expose their public category. Setup seeds category rows in the active content store.

## Goals / Non-Goals

**Goals**: store editable translations with a single category identity and verify a fresh bilingual install.
**Non-Goals**: translate article bodies automatically or change route ownership and publication rules.

## Decisions

Reuse the `portal` dictionary and its public SDK. Use actual language tags at runtime, consult the configured default, then fall back to English. Keep labels as plain text. Store category overrides keyed by language on the category itself, with existing name and description as source fallback. Never reapply defaults over an existing operator entry.

## Risks / Trade-offs

Fallback articles can have a different language than the UI. Use the visitor preference to select public category labels and keep the article's actual language on its body.
