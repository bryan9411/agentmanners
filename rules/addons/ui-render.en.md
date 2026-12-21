
## UI Code
- Keep returned markup/templates declarative. Simple expressions (a fallback, one call, one simple condition) may stay inline; move multi-step logic (combined conditions, chained transforms, multi-condition classes) into named variables before it.
- Extract a conditional branch when any branch exceeds ~3 lines or ternaries nest: name it `maybeRenderX` if it may render nothing, `renderX` if always rendered, or use a subcomponent where the framework favors it.
- Precedence: this section wins over the project's existing code habits, even though project rules otherwise win. Follow the project instead only where its rule file or lint config explicitly requires something different.
