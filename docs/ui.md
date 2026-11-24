# Configurator UI

Use the checked-in shadcn-vue components under `app/components/ui` and Lucide Vue icons (`@lucide/vue`, the current shadcn-vue Lucide package). The app is dark-only and bundles Onest Variable for both Latin and Cyrillic text. The daisyUI theme on legacy pages is temporary; don't use it for new UI.

## Components

- Use semantic tokens (`bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, `border-border`, `text-destructive`) and component variants before custom styling. Don't use palette values or add per-component dark colors.
- Use `flex` or `grid` with `gap-*`, `size-*` for square elements, and `cn()` from `~/lib/utils` to merge conditional classes. Use component classes primarily for layout. Let icons inside components inherit their size; mark decorative icons with `aria-hidden` and label icon-only buttons.
- Compose forms with `FieldGroup`, `Field`, and `FieldLabel`. Group related options with `FieldSet` and `FieldLegend`; put `data-invalid` on the field and `aria-invalid` on the control. Use `SelectItem` inside `SelectGroup` and `TabsTrigger` inside `TabsList`.
- For single-value sliders, pass `thumb-labelledby` and, for units, `thumb-value-text` to label the focusable thumb instead of the wrapper.
- Use `Alert` for callouts, `Badge` for status, `Empty` for empty states, and `Skeleton` for loading placeholders. Use `useNotify().notify` for toasts and `await useConfirm().confirm(...)` for destructive confirmations. Give Dialogs, AlertDialogs and Sheets an accessible title; don't assign overlay z-index by hand.
- `KbKeyboard` is the exception to using a stock visual component. Keep its custom SVG/absolute geometry, keycap legends, and interaction semantics; use theme tokens for its surfaces, selection, borders, and focus.

To add a component, check [shadcn-vue's component docs](https://www.shadcn-vue.com/docs/components), then run `pnpm dlx shadcn-vue@latest add <component>` from `configurator/`. Review the generated source and dependency changes. Don't overwrite customized components without reviewing the registry diff.

## Messages

Use `const { t } = useI18n()` with keys such as `t('keymap.chooseLayer')`. Add the same key under `keymap` in both `i18n/locales/en/keymap.json` and `i18n/locales/ru/keymap.json`. Use your page's namespace, `shell` for navigation and device status, and `common` only for shared controls. The module merges these files when it loads a locale. Don't hard-code user-facing English in labels, warnings, tooltips or toast calls; pass interpolation parameters for dynamic data and use `<i18n-t>` with a named slot for links inside sentences. Product names and physical key legends aren't translated.

For a plural use `t('namespace.count', count)` with two English forms (`{count} key | {count} keys`) and three Russian forms in one/few/many order (`{count} клавиша | {count} клавиши | {count} клавиш`). A Russian message with a special zero form puts it first, before one/few/many. Switch language with `setLocale`, not by mutating `locale`, so the locale files are loaded and the preference cookie is updated. Routes stay the same in both languages.
