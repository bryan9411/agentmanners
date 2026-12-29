
## UI Code
- Keep returned markup/templates declarative. Simple expressions (a fallback, one call, one simple condition) may stay inline; move multi-step logic (combined conditions, chained transforms, multi-condition classes) into named variables before it.
- Extract conditional markup (`&&` or ternary) when any branch is 3 lines or longer, even on one simple condition, or when ternaries nest: name it `maybeRenderX` if it may render nothing, `renderX` if always rendered, or use a subcomponent where the framework favors it.
- Never nest ternaries, in variable assignments too: use one only to pick between two short values on one simple condition. For more cases, use a small named function with early returns (e.g. `getHref()`), or a lookup object when mapping a key to a value.
- Precedence: this section wins over the project's existing code habits, even though project rules otherwise win. Follow the project instead only where its rule file or lint config explicitly requires something different.
