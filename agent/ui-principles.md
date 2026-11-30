# Design and UI principles

For agents building or changing screens. Follow these unless the owner says otherwise.

## Interaction
1. **Choose, don't type.** Every decision is a click: checklists for PK columns, dropdowns of ranked suggestions for FK targets, one-click bulk actions. The only text input is search, plus pasting the metadata itself.
2. **Every number is a door.** A count on Resolve links opens a modal with exactly those items. When the count needs action, the modal shows the action inline, with the first item already expanded.
3. **Show why.** Every inferred PK/FK carries reasons and a confidence. Low confidence is visible (dotted orange lines, "review" badges), never hidden.
4. **Defaults are safe and undoable.** Only non-ambiguous links at ≥ 0.8 are auto-accepted. Rejected links can be restored, PK choices reset, and "Looks right" / "Not a key" reversed.
5. **Focus over hairball.** Explore opens on one table and its 1–2 hops. "Show all" is opt-in. Refocusing doesn't change the selection; only *Start here* and *Only this* replace it.
6. **Preview before commitment.** Ghost (faded) tables show what Expand would add, and Export shows the image before you download it.
7. **Never lose work in the tab.** The view survives page switches and reloads in the tab. Full persistence is opt-in, and a JSON export restores everything.
8. **Always show progress.** Anything over about 100 ms shows a spinner with a message; analysis shows stages and "Table N of M".

## Visual style
- Calm, document-like, neutral: light surfaces, 1px borders, 8px radii, system UI font for chrome, monospace for table/column names (diagram boxes size predictably).
- **Color carries meaning only:** blue = dimension, amber = fact, grey = other, purple dashed = view, faded dashed = potential, accent blue = focus/selection/primary action, orange = needs review, green = done/OK.
- **Lines:** solid = declared, dashed = inferred, dotted orange = pending review, ×N = merged parallel links, arc above a box = self-join.
- **Mermaid-like boxes:** title, rule, then `PK`/`FK`/`PF` lines. Detail levels go names → keys → all columns → types.
- **Themes:** Auto / Light / Dark from CSS tokens on `:root`. The diagram and exports follow the theme.
- **Layout:** one primary (blue) action per card, at the right. Controls grouped in toolbars, with secondary layout controls on a second row. Works at phone width (sidebar stacks above the canvas; tables scroll sideways). Modals: fixed header, only the body scrolls. Popovers stay inside the canvas.
- **Accessibility:** native controls, `type="button"` on buttons, `fieldset` for button groups, `aria-*` on toggles and dialogs, Esc closes modals and popovers, reduced-motion slows the spinner. Mouse-only shortcuts (backdrop click, drag-and-drop) always have a keyboard/button equivalent.
