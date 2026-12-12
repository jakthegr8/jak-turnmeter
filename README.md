# AKJ Turnmeter

A mod for Claude Code. It adds a band above the prompt box that shows what your next turn is likely
to take before you send it, and what the last turn really took.

- **Before you send:** tokens, cost, time and steps for the draft you are typing, how hard the task
  reads (easy, medium or difficult), and whether another model fits it better, with the cost of
  switching counted in.
- **After the turn:** the real tokens, cost, time and steps, whether the turn stayed inside the
  estimate, and how the tokens split into cache reads, cache writes and output.
- **Models:** the same turn priced on Haiku, Sonnet, Opus and Fable, side by side.
- **Turns pane:** every turn of the session, estimate against actual.

[![A 28-second overview told as a taxi ride: the fare before you go, a smaller taxi for a short trip, and the real fare at the end](docs/overview.gif)](docs/overview.mp4)

*The 28-second version, with sample numbers. Click it for the video with sound. Music: Sascha Ende, [ende.app](https://ende.app/en), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*

The desktop app draws cards, pills and a range bar. The terminal draws a compact text grid.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/band-dark.png">
  <img src="docs/band-light.png" width="920" alt="The band above the prompt box in the desktop app: the compact row, and the details view with a next-turn card, a last-turn card and a tile for each model">
</picture>

<sub>The compact row, and the details view with the models open. Sample numbers.</sub>

## Install

At the prompt of a terminal session:

```
/plugin install jak-turnmeter --marketplace jakthegr8/jak-turnmeter
```

Answer `y` to add the marketplace, then choose a scope. The user scope loads the mod in every
session.

From a shell:

```
claude plugin install jak-turnmeter --marketplace jakthegr8/jak-turnmeter
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add
marketplace with `jakthegr8/jak-turnmeter`, then Add plugin.

## Using it

Type a draft and the band fills in. Empty the box, or send the prompt, and the next turn's figures
clear until you type again. The buttons on the band:

| Button | What it does |
| --- | --- |
| Use *model* | Shown when another model fits the task better. Switches the session to it. |
| AI estimate | Asks Haiku to size the draft instead of the built-in word rules. Off by default. |
| Models | Shows the turn priced on each model (details view). |
| Turns | Opens the pane with every turn of the session. `/turnmeter` does the same. |
| Details / Compact | Switches between one row and the full cards. |
| Hide / Show | Folds the band down to its logo. |

Your choice of view, and whether the band is hidden, is kept across sessions. The band follows the
session's model: change it with `/model` or the model picker and the costs are priced again.

A loading mark shows while the band waits: "estimating" while Haiku sizes the draft, "turn running"
while a turn runs and the last turn's figures are about to change.

In the desktop app's details view, the Next turn card glows for a moment when its figures change. If
your system asks for less motion, it does not, and the loading mark stands still.

## How the estimate works

1. The draft's words place it in one of four kinds: question, small edit, multi-file or
   investigation. Each kind has a default range of steps (model requests).
2. Once you have finished a few turns, the step range comes from your own turns of that kind.
3. Tokens follow from the steps and the size of the session's context, since each step reads the
   context again.
4. Cost comes from a price table built into the mod, for Haiku 5.5, Sonnet 5.5, Opus 5.5 and
   Fable 5.2. A model the table does not cover shows no cost.

The result is a range, not a promise. It is rough at first and tightens as it learns. The cost of a
finished turn is the change in the session's cost over that turn, so every cost figure is marked `~`.

## What it keeps and sends

- **Kept across sessions:** up to 200 finished turns as numbers only (kind, steps, tokens, seconds,
  cost, context size). It never keeps prompt text.
- **Kept for the session only:** the first 40 characters of each prompt, to label rows in the Turns
  pane.
- **Sent:** nothing, unless AI estimate is on. Then the first 2,000 characters of the draft go to
  Haiku after you pause typing. Each ask is a small model call on your own account.

## Limits

- The cards on the desktop follow the system's light or dark setting, not the app's theme.
- Prices are built in, so a price change needs a new version of the mod.
- In the desktop app the Use button asks the app to switch the session's model, and the app shows
  no card to confirm: the press is the ask. In the terminal it runs `/model`, which also saves that
  model as the default for new sessions.

## Develop

```
claude plugin validate .
claude plugin test .
claude --plugin-dir .
```

## Licence

MIT. See [LICENSE](LICENSE).
