# Component source

All components under `src/components/ui/` follow the [shadcn/ui new-york-v4](https://ui.shadcn.com/) conventions.
They are adapted from the official registry, using the project's neutral semantic tokens.

Select, Checkbox and AlertDialog are copied from `https://ui.shadcn.com/r/styles/new-york-v4/{component}.json` (Radix), with local import paths. Table keeps `h-10` header height and application horizontal spacing.

Popover and Command are copied from `https://ui.shadcn.com/r/styles/new-york-v4/{component}.json` (Command depends on `cmdk`), with local import paths and `DialogContent closeDisabled` in place of the registry's `showCloseButton`.
