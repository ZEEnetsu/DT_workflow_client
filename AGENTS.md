# Denso Workflow UI guidance

For every new or revised dialog in this project:

- Use a clear header, grouped body, and distinct action area. Give the title, context, inputs, review information, and primary action a readable hierarchy.
- Keep margins, padding, alignment, and spacing consistent across light and dark themes and at mobile and desktop widths. Long forms must scroll without horizontal page overflow; actions should remain easy to find.
- Use the shared dialog and field styles in `client/src/shared/components/Dialog.tsx` and the existing theme tokens. Adapt single-item and multi-item content to their size rather than leaving a sparse table for one item.
- Make inputs helpful: clear labels, suitable controls and input modes, contextual hints, visible validation near the field, keyboard access, and accessible focus and error states. Show useful derived values live when they help a decision.
- Make consequential actions reviewable before submission. Preserve the existing server rules, permissions, and retry behavior unless the task explicitly changes them.
- Check the rendered result at narrow and wide widths in light and dark themes, and test meaningful form behavior.
