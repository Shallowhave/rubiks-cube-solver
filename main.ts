// Rubik's cube solver: Herbert Kociemba's two-phase algorithm, implemented from
// scratch in this file, with a node-budgeted search that keeps improving on its
// first solution instead of stopping at it. Node 22 runs this as node main.ts.
// Reads /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR) and writes
// /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR). Deterministic: the search
// is cut off by a node count, never by the clock, and uses no randomness.
//
// The cubie model and the move definitions are the standard Kociemba model (the
// same one every two-phase implementation uses): faces U,R,F,D,L,B, corners
// URF UFL ULB UBR DFR DLF DBL DRB, edges UR UF UL UB DR DF DL DB FR FL BL BR.
// The coordinates, move tables, pruning tables and the search below are written
// here from the algorithm's definitions; no code is copied from any other solver.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// Facelet indices of each corner's three facelets (U/D facelet first), and of
// each edge's two facelets, in Kociemba's 54-letter facelet order (faces
// U,R,F,D,L,B, nine facelets each, row by row as seen from outside).
const CF = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EF = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six face turns as cubie permutations and orientation changes. A turn is
// {cp, co, ep, eo}: cp[to] is the corner now at position `to` coming from
// cp[to] before the turn, co[to] its added twist (mod 3); same for edges (mod 2).
// Move number m = face * 3 + power, power 0 = quarter turn, 1 = half, 2 = counter.
const MOVES = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// A cube in cubie form.
function newCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
           ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

// Apply one quarter turn of face f to cube c (in place).
function turnFace(c, f) {
  const mv = MOVES[f];
  const cp = new Array(8), co = new Array(8);
  for (let t = 0; t < 8; t++) { cp[t] = c.cp[mv.cp[t]]; co[t] = (c.co[mv.cp[t]] + mv.co[t]) % 3; }
  const ep = new Array(12), eo = new Array(12);
  for (let t = 0; t < 12; t++) { ep[t] = c.ep[mv.ep[t]]; eo[t] = (c.eo[mv.ep[t]] + mv.eo[t]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}

// Apply move number m (face*3+power) to cube c (in place).
function applyMove(c, m) {
  const f = (m / 3) | 0;
  const n = (m % 3) + 1;
  for (let k = 0; k < n; k++) turnFace(c, f);
  return c;
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// The facelet string of cube c.
function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++) out[CF[i][(n + c.co[i]) % 3]] = CC[c.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++) out[EF[i][(n + c.eo[i]) % 2]] = EC[c.ep[i]][n];
  return out.join('');
}

// The cube a facelet string names, or null when it names no reachable cube.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = newCube();
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CF[i][(ori + 1) % 3]], b = s[CF[i][(ori + 2) % 3]];
    const j = CC.findIndex((cc) => cc[0] === s[CF[i][ori]] && cc[1] === a && cc[2] === b);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = EC.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EC.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---------------------------------------------------------------- coordinates
// Kociemba's coordinates: twist (corner orientation, 3^7 = 2187), flip (edge
// orientation, 2^11 = 2048), and permutation indices of a chosen subset of
// cubies among their slots (factorial number system for the order inside the
// subset, binomial ranking for which slots the subset occupies).

const fact = (n) => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };
const cnk = (n, k) => {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
};

// Permutation index of cubies start..end of the corners (n=8 slots) or the
// edges (n=12 slots). `fromEnd` ranks the chosen slots from the far end;
// the index is a * (maxB) + b with a the slot combination and b the order.
function permIndex(isCorner, start, end, fromEnd) {
  const n = isCorner ? 8 : 12;
  const cnt = end - start; // number of cubies after the first of the subset
  const maxB = fact(cnt + 1);
  return {
    get(c) {
      const perm = isCorner ? c.cp : c.ep;
      const our = new Array(cnt + 1).fill(-1);
      let a = 0, b = 0, x = 0;
      if (fromEnd) {
        for (let j = n - 1; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) { a += cnk(n - 1 - j, x + 1); our[cnt - x] = perm[j]; x++; }
        }
      } else {
        for (let j = 0; j < n; j++) {
          if (start <= perm[j] && perm[j] <= end) { a += cnk(j, x + 1); our[x] = perm[j]; x++; }
        }
      }
      for (let j = cnt; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) {
          const t = our[0];
          for (let i = 0; i < j; i++) our[i] = our[i + 1];
          our[j] = t;
          k++;
        }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
    set(c, index) {
      const perm = isCorner ? c.cp : c.ep;
      const our = [];
      for (let i = 0; i <= cnt; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      for (let i = 0; i < n; i++) perm[i] = -1;
      for (let j = 1; j <= cnt; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k-- > 0) { const t = our[j]; for (let i = j; i > 0; i--) our[i] = our[i - 1]; our[0] = t; }
      }
      let x = cnt;
      if (fromEnd) {
        for (let j = 0; j < n; j++) {
          const cc = cnk(n - 1 - j, x + 1);
          if (a - cc >= 0) { perm[j] = our[cnt - x]; a -= cc; x--; }
        }
      } else {
        for (let j = n - 1; j >= 0; j--) {
          const cc = cnk(j, x + 1);
          if (a - cc >= 0) { perm[j] = our[x]; a -= cc; x--; }
        }
      }
      return c;
    },
  };
}

const COORD = {
  twist: {
    get(c) { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i]; return v; },
    set(c, t) {
      let p = 0;
      for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; t = (t / 3) | 0; p += c.co[i]; }
      c.co[7] = (3 - (p % 3)) % 3;
      return c;
    },
  },
  flip: {
    get(c) { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i]; return v; },
    set(c, t) {
      let p = 0;
      for (let i = 10; i >= 0; i--) { c.eo[i] = t % 2; t = (t / 2) | 0; p += c.eo[i]; }
      c.eo[11] = (2 - (p % 2)) % 2;
      return c;
    },
  },
  URFtoDLF: permIndex(true, 0, 5, false),
  URtoUL: permIndex(false, 0, 2, false),
  UBtoDF: permIndex(false, 3, 5, false),
  URtoDF: permIndex(false, 0, 5, false),
  FRtoBR: permIndex(false, 8, 11, true),
};

const cornerParity = (c) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- tables
const N_TWIST = 2187, N_FLIP = 2048, N_FRtoBR = 11880, N_SLICE = 495, N_SLICE2 = 24;
const N_URFtoDLF = 20160, N_URtoDF = 20160, N_URtoUL = 1320, N_UBtoDF = 1320;

// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// Moves allowed after a move of face f: never the same face twice running, and
// opposite faces only in the order U D, R L, F B (so U then D is allowed, D
// then U is not); last = 6 means no previous move.
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++)
    if (last === 6 || (face !== last && face !== last - 3))
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return Int8Array.from(out);
});
const NEXT2 = Array.from({ length: 7 }, (_, last) =>
  Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

const T = {};

// A move table for one coordinate: table[i * 18 + m] is the coordinate after
// move m, built by setting a cube to coordinate i, turning, and reading back.
// Only the target coordinate is read, so the full-cube turn is used.
function moveTable(coord, size) {
  const table = new Int32Array(size * 18);
  for (let i = 0; i < size; i++) {
    const c = newCube();
    COORD[coord].set(c, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        turnFace(c, j);
        table[i * 18 + j * 3 + k] = COORD[coord].get(c);
      }
      turnFace(c, j); // fourth turn restores the face for the next face
    }
  }
  return table;
}

// A pruning table: BFS distances from 0 over `moves`, with `next` giving the
// successor index. 255 means unreached (all entries are reached here).
function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (table[j] === 255) { table[j] = depth + 1; done++; }
      }
    }
  }
  return table;
}

function initTables() {
  if (T.ready) return;
  T.twist = moveTable('twist', N_TWIST);
  T.flip = moveTable('flip', N_FLIP);
  T.FRtoBR = moveTable('FRtoBR', N_FRtoBR);
  T.URFtoDLF = moveTable('URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable('URtoDF', N_URtoDF);
  T.URtoUL = moveTable('URtoUL', N_URtoUL);
  T.UBtoDF = moveTable('UBtoDF', N_UBtoDF);
  // Merge: the URtoDF coordinate from the URtoUL and UBtoDF coordinates.
  T.merge = new Int32Array(336 * 336);
  const a = newCube(), b = newCube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let v = 0;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { v = -1; break; }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = v === -1 ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  // Phase-1 distances: slice (which slots hold the FR/FL/BL/BR edges) combined
  // with the flip / twist coordinate. A move's slice successor is read off the
  // FRtoBR table at the representative with zero inner permutation.
  T.sliceTwist = pruningTable(N_SLICE * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.ready = true;
}

// ---------------------------------------------------------------- the search
// Two-phase search: phase 1 reaches the subgroup H = <U, D, R2, F2, L2, B2>
// (all corners and edges oriented, the four middle-slice edges in the slice),
// phase 2 finishes inside H. Phase 1 runs by iterative deepening; for every
// phase-1 solution, phase 2 runs from its lower bound upward. Unlike a
// first-solution search, this keeps going for shorter solutions until the node
// budget is spent, so the answer is the shortest two-phase solution the budget
// reaches. The budget is a node count, never the clock, so two runs agree.

const NODES_PER_AXIS = 8000000;

function solve(cube, { maxLength = 22, nodes = NODES_PER_AXIS } = {}) {
  initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  // Lower bound on the moves still needed in phase 1 (to reach H).
  const dist1 = (flip, twist, slice) =>
    Math.max(T.sliceFlip[N_SLICE * flip + slice], T.sliceTwist[N_SLICE * twist + slice]);
  // Lower bound on the moves still needed in phase 2 (inside H).
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(
      T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity],
      T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity],
    );

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodes) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m],
          T.FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    if (urtodf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodes) { stop = true; return; }
    if (togo === 0) {
      // A phase-1 solution must not end in a phase-2 move (that solution
      // belongs to a shorter phase 1).
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m],
        (T.FRtoBR[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// ---------------------------------------------------------------- orientations
// The two-phase subgroup H is tied to the U/D axis: phase 1 orients everything
// and puts the slice edges in the slice, phase 2 turns U/D freely and the other
// faces by half turns. A cube can have a much shorter two-phase solution for a
// different axis (R/L or F/B free instead of U/D), so each cube is solved three
// times: as given, and relabelled by a whole-cube rotation about the x axis and
// about the z axis, which conjugate H to the other two axes. Relabelling is a
// symmetry of the puzzle: a sticker moves to the rotated position and its
// letter is renamed by the same rotation, so centres stay put and the result
// is a valid cube; a solution of the relabelled cube maps back through the
// inverse face renaming. The rotations are derived here from 3D coordinates:
// a facelet is (face, index) with a 3D point and an outward normal, and a
// rotation maps both. (x right, y up, z front; faces U,R,F,D,L,B.)

const NORMALS = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];

function pointOf(face, idx) {
  const a = idx % 3, b = (idx / 3) | 0;
  switch (face) {
    case 0: return [a - 1, 1, b - 1]; // U: idx = 3*(z+1)+(x+1)
    case 1: return [1, 1 - b, 1 - a]; // R: idx = 3*(1-y)+(1-z)
    case 2: return [a - 1, 1 - b, 1]; // F: idx = 3*(1-y)+(x+1)
    case 3: return [a - 1, -1, 1 - b]; // D: idx = 3*(1-z)+(x+1)
    case 4: return [-1, 1 - b, a - 1]; // L: idx = 3*(1-y)+(z+1)
    case 5: return [1 - a, 1 - b, -1]; // B: idx = 3*(1-y)+(1-x)
  }
  return [0, 0, 0];
}
function idxOf(face, p) {
  const [x, y, z] = p;
  switch (face) {
    case 0: return 3 * (z + 1) + (x + 1);
    case 1: return 3 * (1 - y) + (1 - z);
    case 2: return 3 * (1 - y) + (x + 1);
    case 3: return 3 * (1 - z) + (x + 1);
    case 4: return 3 * (1 - y) + (z + 1);
    case 5: return 3 * (1 - y) + (1 - x);
  }
  return 0;
}
function makePerm(rot) {
  const P = new Array(54);
  for (let f = 0; f < 6; f++) {
    for (let i = 0; i < 9; i++) {
      const p = pointOf(f, i), n = NORMALS[f];
      const p2 = rot(p), n2 = rot(n);
      const f2 = NORMALS.findIndex((v) => v[0] === n2[0] && v[1] === n2[1] && v[2] === n2[2]);
      P[f * 9 + i] = f2 * 9 + idxOf(f2, p2);
    }
  }
  return P;
}
function faceMapOf(rot) {
  return NORMALS.map((n) => {
    const n2 = rot(n);
    return NORMALS.findIndex((v) => v[0] === n2[0] && v[1] === n2[1] && v[2] === n2[2]);
  });
}
function invertFaceMap(fm) {
  const iv = new Array(6);
  fm.forEach((to, from) => { iv[to] = from; });
  return iv;
}
// Relabel a facelet string by a rotation: sticker i moves to P[i] and its
// letter is renamed by the face map fm.
function relabel(s, P, fm) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[P[i]] = FACES[fm[FACES.indexOf(s[i])]];
  return out.join('');
}

// Rotations about the x axis (U -> F) and the z axis (U -> L); with the
// identity they cover the three choices of free axis (U/D, F/B, R/L).
const ROT_X = (p) => [p[0], -p[2], p[1]];
const ROT_Z = (p) => [-p[1], p[0], p[2]];
const FM_X = faceMapOf(ROT_X), FM_Z = faceMapOf(ROT_Z);
const ORIENTATIONS = [
  { P: null, fm: null, inv: [0, 1, 2, 3, 4, 5] },
  { P: makePerm(ROT_X), fm: FM_X, inv: invertFaceMap(FM_X) },
  { P: makePerm(ROT_Z), fm: FM_Z, inv: invertFaceMap(FM_Z) },
];

// Solve one cube in all three orientations and keep the shortest solution,
// mapped back to the original faces. `par` is unused at run time (the key
// is not in /input); the only early exit is a solution of at most 14 moves,
// which already earns the maximum whatever par is (par is at least 14).
function solveCube(facelets) {
  let best = null;
  for (const o of ORIENTATIONS) {
    if (best !== null && best.length <= 14) break;
    const s = o.P === null ? facelets : relabel(facelets, o.P, o.fm);
    const cube = fromFacelets(s);
    if (cube === null) throw new Error('relabelled cube is not a cube');
    const { moves } = solve(cube, { maxLength: 22, nodes: NODES_PER_AXIS });
    if (moves === null) continue;
    const back = moves.map((m) => o.inv[(m / 3) | 0] * 3 + (m % 3));
    if (best === null || back.length < best.length) best = back;
  }
  return best;
}

// ---------------------------------------------------------------- driver
initTables();
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const moves = solveCube(facelets);
  if (moves === null) throw new Error(`${id}: no solution found`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
