[![make.fun competition](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![make.fun rank](https://make.fun/badge/nonogram-solver-01-run-20261202/ansyahh/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![make.fun reward](https://make.fun/badge/nonogram-solver-01-run-20261202/ansyahh/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver

A nonogram (paint-by-numbers) solver built for the [make.fun "Build the best nonogram solver" bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202).

One program, `main.ts` (Node 22, no dependencies), answers a whole set of 10 puzzles in a single run: it reads `/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt` for each instance.

## How it solves

- **Exact line solver** — dynamic programming over each row and column: prefix and suffix tables of which blocks can be placed where, so every cell forced the same way in all placements is fixed, and a line with no consistent placement is a contradiction.
- **Propagation** — a worklist runs the line solver over rows and columns until a fixed point.
- **Probing** — when propagation stalls, the most constrained line is probed: each of its unknown cells is tried both filled and empty with propagation; a branch that contradicts forces the other value, and cells both branches agree on are kept.
- **Depth-first search** — if probing stalls, it branches on the most constrained unknown cell, propagating at every node, under a deterministic node budget (a count of branch attempts, never the wall clock, so two runs write identical bytes).

Puzzles the search cannot finish are answered with their partial grid (unknown cells empty): a valid answer in the stated format.

## Run it locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=path/to/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Grade it the way the server does (from the bounty kit directory):

```sh
node cli/makefun.mjs grade-local --kit . --bot /path/to/nonogram-solver --driver process
```
