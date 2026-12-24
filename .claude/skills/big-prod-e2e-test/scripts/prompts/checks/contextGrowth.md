## Step

Context growth. Open `{{SESSION_URL}}&tab=context-growth` and wait for the turn rows (`data-testid="growth-row"`) to load. Do not open `tab=charts`: it redirects to the dashboard.
- The step rows are hidden until a turn is expanded: press the "Expand steps" button (its title, shown as `▶`) on the first turn row that has one. Do not click the row itself, that opens another modal.
- Find the first step row (`data-testid="growth-step-row"`) that shows tool calls, and click it.
- In the step details modal (`data-testid="step-details-modal"`) count the call blocks (`data-testid="step-call-block"`).
- Take a screenshot, filename `{{SHOT_CONTEXT_GROWTH}}`, with the modal open. Then close the modal.

## Judge

- `contextGrowth`: passes iff the Context Growth tab, with a turn expanded, shows at least one `growth-step-row` with tool calls, and its `step-details-modal` lists at least one `step-call-block`.

## Fields

"contextGrowth": { "status": "pass", "observed": "<step row opened, number of call blocks>", "note": "", "screenshot": "{{SHOT_REL}}/context-growth.png" }
