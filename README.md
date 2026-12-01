# Rubik's Cube solver: two-phase plus three-axis search

A hand-written Kociemba two-phase solver in a single `main.ts` (Node 22,
standard library only: `node:fs` and `node:path` for reading the cubes and
writing the solutions, as the contract requires).

## Method

Each cube is a cubie state (corner permutation/orientation, edge
permutation/orientation) parsed from its 54-letter facelet string
(Kociemba order, faces U, R, F, D, L, B). The solver is the classic
two-phase algorithm:

- **Phase 1** searches for a sequence that reaches the subgroup
  H = <U, D, R2, F2, L2, B2>: all corners and edges oriented and the
  four middle-slice edges inside the slice. It runs by iterative
  deepening, guided by pruning tables (see below).
- **Phase 2** finishes inside H, where only U/D turns and half turns of
  the other faces are allowed, also by iterative deepening from its
  lower bound upward.

Unlike a first-solution search, this keeps searching until a fixed
node budget is spent and keeps the shortest solution found, so the
answer is the shortest two-phase solution the budget reaches.

**Three axes.** The subgroup H is tied to the U/D axis, and a cube can
have a much shorter two-phase solution with a different axis free
(R/L or F/B). So every cube is solved three times: as given, and
relabelled by a whole-cube rotation about the x axis and about the
z axis, which conjugate H to the other two axes. Relabelling is a
symmetry of the puzzle: a sticker moves to the rotated position and
its letter is renamed by the same rotation, so the centres stay put
and the result is a valid cube; a solution of the relabelled cube is
mapped back through the inverse face renaming. Each orientation gets
a node budget of 8,000,000; the shortest of the three solutions is
written out. (A solution of 14 moves or fewer already earns the
maximum whatever par is, so later orientations are skipped then.)

## Lookup tables and data

Every table is **generated at run time** by the program itself; no
precomputed data is shipped and no table is copied from anywhere.

- `MOVE_DEFS` — the six face turns (U, R, F, D, L, B) as cubie
  permutations/orientations. These are the standard Kociemba cubie
  definitions of the six quarter turns, written out by hand from the
  standard model.
- `CF`, `EF`, `COF`, `EOF` — the facelet indices of each corner/edge
  and the orientation factors. These are the standard Kociemba
  facelet layout (54 facelets, faces U, R, F, D, L, B), written out
  by hand.
- Coordinate and move tables (`moveTwist`, `moveFlip`, `moveSlice`,
  `moveURtoDF`, `moveURFtoDLF`, `moveURtoUL`, `moveUBtoDF`,
  `moveMerge`) — built at start-up by applying the move definitions
  to the coordinates (the `coord*` and `applyMove` functions).
- Pruning tables (`prunSliceFlip`, `prunSliceTwist`,
  `prunSliceURFtoDLF`, `prunSliceURtoDF`) — built at start-up by
  breadth-first search from the solved coordinate over the move
  tables; they give exact lower bounds on the remaining phase-1
  (and phase-2, via `merge`) depth.
- The orientation relabelling (`pointOf`, `idxOf`, `NORMALS`) — the
  facelet permutation and face renaming for the x and z rotations,
  derived at run time from the 3D geometry of the cube (a facelet is
  a 3D point plus an outward normal; a rotation maps both).

## Input

The solver takes only the scramble as input: it reads
`$MAKEFUN_INPUT_DIR/<id>/cube.txt` (default `/input`) and writes
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (default `/output`), one
space-separated move list per cube. It makes no network calls, reads
no clock, uses no randomness, and is deterministic: the same input
always produces the same output, because all budgets are node counts.

## Practice-set result

Official kit scorer on the 10 practice cubes: **684,838**
(baseline two-phase 1.0.0 scores 564,967 on the same set), in about
13 s locally. Per-cube moves vs par: i001 16/14, i002 19/15,
i003 20/14, i004 20/14, i005 17/16, i006 20/14, i007 20/14,
i008 19/15, i009 20/16, i010 20/15.
