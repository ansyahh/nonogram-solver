// Nonogram solver for the make.fun "Build the best nonogram solver" bounty.
// Written from the bounty specification (RULES.txt) and first principles:
// an exact line solver by dynamic programming, constraint propagation to a
// fixed point, probing (try both values of a cell, keep what both branches
// agree on), and depth-first search with propagation at every node.
//
// Determinism: every budget is a count of work (probe rounds, search nodes),
// never the wall clock, so two executions write the same bytes.
//
// Input:  /input/<id>/puzzle.txt (or $MAKEFUN_INPUT_DIR/<id>/puzzle.txt)
//   line 1: "<width> <height>"
//   then <height> lines of row clues, then <width> lines of column clues;
//   a clue line holds the block lengths separated by spaces ("0" = no block).
// Output: /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR): one line a row,
//   '#' filled, '.' empty, newline after each line.
//
// A puzzle left unsolved is answered with its partial grid (unknowns empty):
// a valid answer in the stated format, worth 0 for that instance.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Cell states.
const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

type Puzzle = {
  id: string;
  width: number;
  height: number;
  rowClues: number[][];
  colClues: number[][];
};

// ---------------------------------------------------------------------------
// Exact line solver.
//
// known: length n, values UNKNOWN / FILLED / EMPTY.
// clues: block lengths for the line.
// out:   length n, receives the forced value per cell (0 = not forced).
// Returns false when no placement of the clues is consistent with known.
//
// Two DP tables over prefixes/suffixes:
//   A[i][j]: the first j blocks can be placed in cells [0, i).
//   C[i][j]: the last j blocks can be placed in cells [i, n).
// A placement of block j at [s, s+b) needs the prefix before it (with the
// separating cell empty) and the suffix after it (with its separating cell
// empty); a cell can be filled iff some placeable block covers it, and can
// be empty iff the blocks split around it. A cell forced one way in every
// placement is forced; a cell possible neither way means contradiction.
function solveLine(known: Uint8Array, clues: number[], out: Uint8Array): boolean {
  const n = known.length;
  const k = clues.length;
  const W = k + 1;
  // Prefix counts of known-empty cells, for O(1) "no empty cell in range".
  const emp = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) emp[i + 1] = emp[i] + (known[i] === EMPTY ? 1 : 0);
  const segOK = (s: number, e: number): boolean => emp[e] - emp[s] === 0;

  const A = new Uint8Array((n + 1) * W);
  A[0] = 1;
  for (let i = 1; i <= n; i++) {
    A[i * W] = A[(i - 1) * W] && known[i - 1] !== FILLED ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const b = clues[j - 1];
      let v = 0;
      if (A[(i - 1) * W + j] && known[i - 1] !== FILLED) {
        v = 1; // cell i-1 empty, first j blocks already placed before it
      } else if (i >= b && segOK(i - b, i)) {
        // Block j-1 occupies [i-b, i); the cell before it must be empty.
        const s = i - b;
        const pre =
          s === 0 ? (j - 1 === 0 ? 1 : 0) : A[(s - 1) * W + (j - 1)] && known[s - 1] !== FILLED ? 1 : 0;
        if (pre) v = 1;
      }
      A[i * W + j] = v;
    }
  }

  const C = new Uint8Array((n + 1) * W);
  C[n * W] = 1;
  for (let i = n - 1; i >= 0; i--) {
    C[i * W] = C[(i + 1) * W] && known[i] !== FILLED ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const b = clues[k - j]; // first of the last j blocks
      let v = 0;
      if (C[(i + 1) * W + j] && known[i] !== FILLED) {
        v = 1; // cell i empty, last j blocks placed after it
      } else if (i + b <= n && segOK(i, i + b)) {
        // Block k-j occupies [i, i+b); the cell after it must be empty.
        const e = i + b;
        const suf =
          e === n ? (j - 1 === 0 ? 1 : 0) : C[(e + 1) * W + (j - 1)] && known[e] !== FILLED ? 1 : 0;
        if (suf) v = 1;
      }
      C[i * W + j] = v;
    }
  }

  if (!A[n * W + k]) return false;

  // Cells some placeable block can cover.
  const canFill = new Uint8Array(n);
  for (let j = 0; j < k; j++) {
    const b = clues[j];
    for (let s = 0; s + b <= n; s++) {
      if (!segOK(s, s + b)) continue;
      const pre = s === 0 ? (j === 0 ? 1 : 0) : A[(s - 1) * W + j] && known[s - 1] !== FILLED ? 1 : 0;
      if (!pre) continue;
      const e = s + b;
      const suf =
        e === n
          ? k - j - 1 === 0
            ? 1
            : 0
          : C[(e + 1) * W + (k - j - 1)] && known[e] !== FILLED
            ? 1
            : 0;
      if (!suf) continue;
      for (let p = s; p < e; p++) canFill[p] = 1;
    }
  }
  // Cells that can stay empty: the blocks split around them.
  const canEmpty = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    if (known[p] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (A[p * W + j] && C[(p + 1) * W + (k - j)]) {
        canEmpty[p] = 1;
        break;
      }
    }
  }

  for (let p = 0; p < n; p++) {
    if (canFill[p] && !canEmpty[p]) out[p] = FILLED;
    else if (canEmpty[p] && !canFill[p]) out[p] = EMPTY;
    else if (!canFill[p] && !canEmpty[p]) return false;
    else out[p] = UNKNOWN;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Propagation: run the line solver over rows and columns until a fixed point.
// A worklist holds the lines that may have learned something new.
// `seeds` (encoded line ids: row r as r, column c as -(c+1)) starts the
// worklist; with no seeds every line starts dirty. Callers that change a
// single cell of an already-propagated grid pass only that cell's row and
// column, which makes probing and search far cheaper than re-solving the
// whole grid each time.
function propagate(
  grid: Uint8Array,
  width: number,
  height: number,
  rowClues: number[][],
  colClues: number[][],
  seeds?: number[] | null,
): boolean {
  const maxLen = Math.max(width, height);
  const known = new Uint8Array(maxLen);
  const forced = new Uint8Array(maxLen);
  const rowDirty = new Uint8Array(height);
  const colDirty = new Uint8Array(width);
  const stack: number[] = [];
  if (seeds && seeds.length > 0) {
    for (const id of seeds) {
      if (id >= 0) {
        if (!rowDirty[id]) {
          rowDirty[id] = 1;
          stack.push(id);
        }
      } else if (!colDirty[-id - 1]) {
        colDirty[-id - 1] = 1;
        stack.push(id);
      }
    }
  } else {
    rowDirty.fill(1);
    colDirty.fill(1);
    for (let r = height - 1; r >= 0; r--) stack.push(r);
    for (let c = width - 1; c >= 0; c--) stack.push(-(c + 1));
  }
  while (stack.length > 0) {
    const id = stack.pop() as number;
    if (id >= 0) {
      const r = id;
      if (!rowDirty[r]) continue;
      rowDirty[r] = 0;
      for (let c = 0; c < width; c++) known[c] = grid[r * width + c];
      if (!solveLine(known.subarray(0, width), rowClues[r], forced.subarray(0, width))) return false;
      for (let c = 0; c < width; c++) {
        if (forced[c] !== UNKNOWN && grid[r * width + c] === UNKNOWN) {
          grid[r * width + c] = forced[c];
          if (!colDirty[c]) {
            colDirty[c] = 1;
            stack.push(-(c + 1));
          }
        }
      }
    } else {
      const c = -id - 1;
      if (!colDirty[c]) continue;
      colDirty[c] = 0;
      for (let r = 0; r < height; r++) known[r] = grid[r * width + c];
      if (!solveLine(known.subarray(0, height), colClues[c], forced.subarray(0, height))) return false;
      for (let r = 0; r < height; r++) {
        if (forced[r] !== UNKNOWN && grid[r * width + c] === UNKNOWN) {
          grid[r * width + c] = forced[r];
          if (!rowDirty[r]) {
            rowDirty[r] = 1;
            stack.push(r);
          }
        }
      }
    }
  }
  return true;
}

function isSolved(grid: Uint8Array): boolean {
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return false;
  return true;
}

function countUnknown(grid: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) n++;
  return n;
}

// The unknown cells of the most constrained line (fewest unknowns, > 0),
// returned as grid indices, or null when the grid is solved.
function pickProbeLine(
  grid: Uint8Array,
  width: number,
  height: number,
): number[] | null {
  let best: number[] | null = null;
  let bestCount = Number.POSITIVE_INFINITY;
  for (let r = 0; r < height; r++) {
    const cells: number[] = [];
    for (let c = 0; c < width; c++) if (grid[r * width + c] === UNKNOWN) cells.push(r * width + c);
    if (cells.length > 0 && cells.length < bestCount) {
      best = cells;
      bestCount = cells.length;
      if (bestCount === 1) return best;
    }
  }
  for (let c = 0; c < width; c++) {
    const cells: number[] = [];
    for (let r = 0; r < height; r++) if (grid[r * width + c] === UNKNOWN) cells.push(r * width + c);
    if (cells.length > 0 && cells.length < bestCount) {
      best = cells;
      bestCount = cells.length;
      if (bestCount === 1) return best;
    }
  }
  return best;
}

// One full probing round: try both values of every unknown cell, in grid
// order. A branch that contradicts forces the other value, applied at once
// with propagation; cells both branches agree on are collected and applied
// at the end of the round. Returns the number of cells forced, or -1 when
// the grid is contradictory (a valid puzzle never is).
function fullProbeRound(
  grid: Uint8Array,
  width: number,
  height: number,
  rowClues: number[][],
  colClues: number[][],
): number {
  let forced = 0;
  const agreed = new Map<number, number>();
  for (let cell = 0; cell < grid.length; cell++) {
    if (grid[cell] !== UNKNOWN) continue;
    const r = (cell / width) | 0;
    const c = cell % width;
    const seeds = [r, -(c + 1)];
    const g1 = grid.slice();
    g1[cell] = FILLED;
    const ok1 = propagate(g1, width, height, rowClues, colClues, seeds);
    const g2 = grid.slice();
    g2[cell] = EMPTY;
    const ok2 = propagate(g2, width, height, rowClues, colClues, seeds);
    if (!ok1 && !ok2) return -1;
    if (!ok1) {
      grid[cell] = EMPTY;
      if (!propagate(grid, width, height, rowClues, colClues, seeds)) return -1;
      forced++;
      continue;
    }
    if (!ok2) {
      grid[cell] = FILLED;
      if (!propagate(grid, width, height, rowClues, colClues, seeds)) return -1;
      forced++;
      continue;
    }
    // Both branches survive: keep what they agree on.
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] === UNKNOWN && g1[i] !== UNKNOWN && g1[i] === g2[i]) agreed.set(i, g1[i]);
    }
  }
  if (agreed.size > 0) {
    const seeds: number[] = [];
    const seenR = new Set<number>();
    const seenC = new Set<number>();
    for (const [i, v] of agreed) {
      if (grid[i] === UNKNOWN) {
        grid[i] = v;
        forced++;
        const r = (i / width) | 0;
        const c = i % width;
        if (!seenR.has(r)) {
          seenR.add(r);
          seeds.push(r);
        }
        if (!seenC.has(c)) {
          seenC.add(c);
          seeds.push(-(c + 1));
        }
      } else if (grid[i] !== v) {
        return -1;
      }
    }
    if (seeds.length > 0 && !propagate(grid, width, height, rowClues, colClues, seeds)) return -1;
  }
  return forced;
}

// Depth-first search with propagation at every node. The node budget is a
// count of branch attempts, so the search is deterministic. Returns true
// when the grid in place is solved.
function dfs(
  grid: Uint8Array,
  width: number,
  height: number,
  rowClues: number[][],
  colClues: number[][],
  budget: { nodes: number },
): boolean {
  if (isSolved(grid)) return true;
  if (budget.nodes <= 0) return false;
  const cells = pickProbeLine(grid, width, height);
  if (cells === null) return true;
  const cell = cells[0];
  const r = (cell / width) | 0;
  const c = cell % width;
  const seeds = [r, -(c + 1)];
  for (const value of [FILLED, EMPTY]) {
    budget.nodes--;
    if (budget.nodes < 0) return false;
    const next = grid.slice();
    next[cell] = value;
    if (!propagate(next, width, height, rowClues, colClues, seeds)) continue;
    if (isSolved(next)) {
      grid.set(next);
      return true;
    }
    if (dfs(next, width, height, rowClues, colClues, budget)) {
      grid.set(next);
      return true;
    }
    if (budget.nodes <= 0) return false;
  }
  return false;
}

function solvePuzzle(p: Puzzle): { grid: Uint8Array; solved: boolean } {
  const { width, height, rowClues, colClues } = p;
  const grid = new Uint8Array(width * height);
  if (!propagate(grid, width, height, rowClues, colClues)) return { grid, solved: false };
  if (isSolved(grid)) return { grid, solved: true };
  // Full probing rounds until one forces nothing (or the puzzle is solved).
  // Cheap when it works: each round costs one pair of propagations per
  // unknown cell, and the count shrinks as cells are forced.
  for (let round = 0; round < 25; round++) {
    const forced = fullProbeRound(grid, width, height, rowClues, colClues);
    if (forced < 0) return { grid, solved: false };
    if (isSolved(grid)) return { grid, solved: true };
    if (forced === 0) break;
  }
  if (isSolved(grid)) return { grid, solved: true };
  // Only a small residue is worth searching: a large one means the tree is
  // far too big for the wall budget, so the time is better saved.
  if (countUnknown(grid) <= 400) {
    const nodeBudget = { nodes: 10000 };
    const ok = dfs(grid, width, height, rowClues, colClues, nodeBudget);
    return { grid, solved: ok && isSolved(grid) };
  }
  return { grid, solved: false };
}

// ---------------------------------------------------------------------------
// I/O

function parsePuzzle(id: string, text: string): Puzzle {
  const lines = text.split('\n').map((l) => l.trim());
  const [width, height] = lines[0].split(/\s+/).map(Number);
  const parseClue = (line: string | undefined): number[] => {
    if (line === undefined || line === '' || line === '0') return [];
    return line.split(/\s+/).map(Number);
  };
  const rowClues: number[][] = [];
  for (let r = 0; r < height; r++) rowClues.push(parseClue(lines[1 + r]));
  const colClues: number[][] = [];
  for (let c = 0; c < width; c++) colClues.push(parseClue(lines[1 + height + c]));
  return { id, width, height, rowClues, colClues };
}

function gridText(p: Puzzle, grid: Uint8Array): string {
  const rows: string[] = [];
  for (let r = 0; r < p.height; r++) {
    let line = '';
    for (let c = 0; c < p.width; c++) line += grid[r * p.width + c] === FILLED ? '#' : '.';
    rows.push(line);
  }
  return rows.join('\n') + '\n';
}

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(INPUT).sort()) {
  const puzzle = parsePuzzle(id, readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8'));
  const { grid, solved } = solvePuzzle(puzzle);
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), gridText(puzzle, grid));
  if (process.env.MAKEFUN_VERBOSE) {
    // stderr only; never part of the answer bytes.
    console.error(`${id}: ${puzzle.width}x${puzzle.height} ${solved ? 'solved' : 'unsolved'} (${countUnknown(grid)} unknown)`);
  }
}
