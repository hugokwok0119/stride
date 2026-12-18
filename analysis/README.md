# Stride analysis

This package checks the engine's two forecasts with an independent Python twin: running
efficiency with its 80% band, and the weekly chance of training. It runs a walk-forward backtest
on one export, a simulation with synthetic athletes whose true noise is known, and a forward test
of forecasts logged before their outcome.

## Setup

Install [uv](https://docs.astral.sh/uv/), then run `uv sync` in this folder. It installs Python
3.14 and the locked dependencies into `analysis/.venv`. Run the Python commands below from this
folder and the npm commands from the repository root.

Create a folder outside every git repository and point `STRIDE_PRIVATE_DIR` at it:

```sh
export STRIDE_PRIVATE_DIR="$HOME/stride-private"
```

There is no default. Every writer refuses a folder that is inside a git repository, also through
a symlink.

## Commands

1. `npm run analysis:check` runs the formatter, the linter, mypy and the tests with the coverage
   gate.
2. `npm run analysis:export -- <file> [--as-of YYYY-MM-DD]` turns a Stride backup or a Strava
   `activities.csv` into the cleaned `activities.json`. The as-of date is the day the file was
   downloaded. A backup carries its own date; a Strava file needs `--as-of`.
3. `npm run analysis:log -- <file> [--as-of YYYY-MM-DD]` appends today's forecasts to
   `forecasts.jsonl`. It refuses a source more than one day old, because a forecast made from
   stale data would not be a forecast.
4. `uv run python -m stride_analysis.report` reads the private export and log, checks that the
   Python twin matches the engine's own backtest, writes `results/history-summary.json` and
   prints it.
5. `uv run python -m stride_analysis.render synthetic|private` executes
   `notebooks/validation.ipynb` to HTML. `synthetic` uses a seeded synthetic athlete and writes
   `results/validation-synthetic.html`. `private` uses the private files and writes
   `validation-private.html` into `STRIDE_PRIVATE_DIR`. The mode alone decides the folder. A
   render that would put a local path into the HTML fails and writes nothing.

## Private files

All personal data stays in `STRIDE_PRIVATE_DIR`, with file mode 0600:

- `activities.json`: dates, kinds and measurements of each activity, from `analysis:export`.
- `forecasts.jsonl`: one logged forecast per line, from `analysis:log`. If it is missing, the log
  is empty.
- `validation-private.html`: the notebook rendered on the real history.

The repository holds only the synthetic HTML and the aggregate summary.

## What the summary means

A check with fewer than 5 folds shows its count and `null` for every metric. Efficiency is metres
per minute per heart beat above resting heart rate.

`runs` is the running walk-forward: each fold forecasts the next run from all runs before it.

- `folds`: forecasts scored.
- `mae_model`, `mae_last_value`, `mae_linear`: mean absolute miss in efficiency units of the
  model, of repeating the last run, and of a least-squares line.
- `mae_gain_low`, `mae_gain_high`: a seeded bootstrap 95% interval of the mean of the last-value
  miss minus the model miss. Above zero means the model beats repeating the last run.
- `current`: the bands as the engine draws them. `inside` of `folds` actual runs fell inside,
  `rate` is the share, `low` and `high` are its Wilson 95% interval, and `consistent` is true when
  a two-sided binomial test does not reject 80% at the 0.10 level. `interval_score` is the mean
  band score on log values: the width plus 10 times any miss, lower is better. The committed
  `results/history-summary.json` was computed before the Task 10 widening, with the old constants.
- `rescaled`: the same fields with each band widened by that fold's `band_scale`.
- `scale`: the band scale on all runs, the root mean squared standardised miss. Near 1 means the
  bands match the misses.
- `by_gap`: coverage and errors for folds whose gap since the last run is 0 to 7, 8 to 28, or 29
  or more days.
- `ahead`: the same at least 28 and 84 days ahead. These targets overlap, so they describe the
  bands and do not test them.
- `by_rest`: coverage and the model to last-value error ratio at resting heart rate 50, 60 and
  70, which shows how much the result depends on that guess.

`weeks` is the weekly walk-forward of the chance of training.

- `folds`: weeks scored.
- `brier_model`, `brier_last`, `brier_linear`, `brier_base`: mean squared error of the chance of
  training in a week, for the model, last week, a straight line and the base rate. Lower is
  better.
- `count_mae_model` and the three baselines: mean absolute miss of the number of sessions.
- `blocks`, `block_coverage`, `block_nominal`: four-week blocks scored, the share whose count of
  trained weeks fell inside the model's interval, and that interval's nominal coverage, which is
  above 80% because counts are whole numbers.

`forward` scores logged forecasts against a later export: `runs` and `weeks` scored, band
`coverage` (the same fields as `current`), `mae_model`, `mae_last_value` and the weekly `brier`.

`proposal` is `widen` only if the current bands are not consistent, the rescaled bands are
consistent, and the rescaled band score is lower. Otherwise it is `keep`. The engine's constants
were chosen after looking at the owner's history, so the backtest on that history is not a clean
forward test; the logged forecasts are.
