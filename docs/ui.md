# Configurator UI

Use the checked-in shadcn-vue components under `app/components/ui` and Lucide Vue icons (`@lucide/vue`). Workbench is a fixed dark theme with graphite surfaces and a lime accent. Onest Variable (UI) and JetBrains Mono Variable (technical values) are bundled locally with Latin and Cyrillic glyphs.

## Components

- Use semantic tokens (`bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, `border-border`, `text-destructive`) and component variants before custom styling. Don't use palette values or add per-component dark colors.
- Use `flex` or `grid` with `gap-*`, `size-*` for square elements, and `cn()` from `~/lib/utils` to merge conditional classes. Use component classes primarily for layout. Let icons inside components inherit their size; mark decorative icons with `aria-hidden` and label icon-only buttons.
- Compose forms with `FieldGroup`, `Field`, and `FieldLabel`. Group related options with `FieldSet` and `FieldLegend`; put `data-invalid` on the field and `aria-invalid` on the control. Use `SelectItem` inside `SelectGroup` and `TabsTrigger` inside `TabsList`.
- For single-value sliders, pass `thumb-labelledby` and, for units, `thumb-value-text` to label the focusable thumb instead of the wrapper.
- Use `Alert` for callouts, `Badge` for status, `Empty` for empty states, and `Skeleton` for loading placeholders. Use `useNotify().notify` for toasts and `await useConfirm().confirm(...)` for destructive confirmations. Give Dialogs, AlertDialogs and Sheets an accessible title; don't assign overlay z-index by hand.
- `KbKeyboard` is the exception to using a stock visual component. Keep its custom SVG/absolute geometry, keycap legends, and interaction semantics; use theme tokens for its surfaces, selection, borders, and focus.

To add a component, check [shadcn-vue's component docs](https://www.shadcn-vue.com/docs/components), then run `pnpm dlx shadcn-vue@latest add <component>` from `configurator/`. Review the generated source and dependency changes. Don't overwrite customized components without reviewing the registry diff.

## Workbench tokens and motion

- Use `--background`, `--card`, and `--popover` for graphite surfaces. Reserve lime (`--primary`, `--ring`) for primary buttons, selected items, indicators, and keyboard focus. `--accent` is a neutral hover surface.
- Each layer takes `var(--layer-N)` where `N = index % 8`; the palette is `--layer-0` through `--layer-7`. Use the **target** layer index on keycaps that switch layers. Keep labels visible so color is never the only way to identify a layer.
- Keycap surfaces use `--keycap-face`, `--keycap-edge`, `--keycap-highlight`, and `--keycap-border`. Use `--keycap-pressed` for the depressed face and `--keycap-selected` for the selection ring.
- Use `font-mono` (`--font-mono`) for keycodes, hex values, keyboard legends, measurements and other technical numbers. Keep Onest for labels and prose. Use `tabular-nums` for aligned numbers that remain in Onest.
- Apply `workbench-legend-enter` to a legend keyed by layer, `workbench-key-flash` to a tester key when it flashes, and `workbench-tab-indicator` to the movable tab underline. All three run only when `prefers-reduced-motion` allows them. Keep the final state readable without animation.

## Command palette

The shell opens it with **⌘K** or **Ctrl+K** and supplies navigation and language commands. Register page actions during setup; use a getter so localized labels and disabled states stay current:

```ts
const { register } = useCommands()
register(() => [{
  id: 'keymap:undo',
  group: 'actions',
  label: t('keymap.undo'),
  disabled: !canUndo.value,
  run: undo,
}])
```

A command has a unique `id`, `label`, `group` (`navigation`, `layers`, `keycodes`, `actions`, or `language`), and `run: () => unknown`. Optional `keywords` is a list of searchable strings, and `shortcut` displays an existing shortcut without binding it. Omit a command to hide it; set `disabled` to keep it visible but prevent activation. The command source can be an array, ref, or getter. `register` returns an unregister function and also unregisters when its Vue scope ends. The palette exposes `groups` (computed groups with `id` and `commands`) and `open` (a writable boolean ref).

The Keymap workspace uses `?tab=combos`, `?tab=macros`, `?tab=tapdance`, and `?tab=text`; omitting `tab` opens Keys. The legacy `/combos`, `/macros`, and `/key-actions` links forward to their tabs and retain other query parameters and the hash, including through the connect screen.

## Messages

Use `const { t } = useI18n()` with keys such as `t('keymap.chooseLayer')`. Add the same key under `keymap` in both `i18n/locales/en/keymap.json` and `i18n/locales/ru/keymap.json`. Use your page's namespace, `shell` for navigation and device status, and `common` only for shared controls. The module merges these files when it loads a locale. Don't hard-code user-facing English in labels, warnings, tooltips or toast calls; pass interpolation parameters for dynamic data and use `<i18n-t scope="global">` with a named slot for links inside sentences. Product names and physical key legends aren't translated.

For a plural use `t('namespace.count', count)` with two English forms (`{count} key | {count} keys`) and three Russian forms in one/few/many order (`{count} клавиша | {count} клавиши | {count} клавиш`). A Russian message with a special zero form puts it first, before one/few/many. Switch language with `setLocale`, not by mutating `locale`, so the locale files are loaded and the preference cookie is updated. Routes stay the same in both languages.
