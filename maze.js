// maze.js: builds a maze on the SERVER.
// Same recursive backtracker + loops as before, moved out of the page.

// straightBias: 0 = turn at random every cell (very twisty),
//               0.65 = keep going straight 65% of the time when possible (longer corridors)
function generateMaze(rows, cols, loopChance, straightBias = 0.65) {
  // ---- 1. Build the grid: every cell starts with all 4 walls ----
  const grid = [];
  for (let r = 0; r < rows; r++) {
    const row = [];
    for (let c = 0; c < cols; c++) {
      row.push({
        r: r, c: c,
        top: true, right: true, bottom: true, left: true,
        visited: false
      });
    }
    grid.push(row);
  }

  // ---- 2. Neighbours of a cell that are NOT visited ----
  function unvisitedNeighbours(cell) {
    const r = cell.r, c = cell.c;
    const list = [];
    if (r > 0        && !grid[r - 1][c].visited) list.push(grid[r - 1][c]); // above
    if (c < cols - 1 && !grid[r][c + 1].visited) list.push(grid[r][c + 1]); // right
    if (r < rows - 1 && !grid[r + 1][c].visited) list.push(grid[r + 1][c]); // below
    if (c > 0        && !grid[r][c - 1].visited) list.push(grid[r][c - 1]); // left
    return list;
  }

  // ---- 3. Knock down the shared wall between two neighbours ----
  function removeWallBetween(a, b) {
    if (b.c === a.c + 1) { a.right = false;  b.left = false;   }
    if (b.c === a.c - 1) { a.left = false;   b.right = false;  }
    if (b.r === a.r + 1) { a.bottom = false; b.top = false;    }
    if (b.r === a.r - 1) { a.top = false;    b.bottom = false; }
  }

  // ---- 4. Recursive backtracker, with a preference for going straight ----
  const stack = [grid[0][0]];
  grid[0][0].visited = true;
  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    const options = unvisitedNeighbours(current);
    if (options.length === 0) {
      stack.pop();
    } else {
      let next = null;

      // Which way did we come in? (dr, dc) = the step that brought us here.
      // If the cell straight ahead is still unvisited, usually carry on that way.
      if (current.dr !== undefined && Math.random() < straightBias) {
        next = options.find(function (n) {
          return n.r === current.r + current.dr && n.c === current.c + current.dc;
        }) || null;
      }
      // Otherwise (or if straight ahead isn't possible): pick any direction
      if (!next) next = options[Math.floor(Math.random() * options.length)];

      removeWallBetween(current, next);
      next.visited = true;
      next.dr = next.r - current.r;      // remember the direction we entered it from
      next.dc = next.c - current.c;
      stack.push(next);
    }
  }

  // ---- 5. Add loops: knock out some extra inner walls ----
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (c < cols - 1 && grid[r][c].right  && Math.random() < loopChance) removeWallBetween(grid[r][c], grid[r][c + 1]);
      if (r < rows - 1 && grid[r][c].bottom && Math.random() < loopChance) removeWallBetween(grid[r][c], grid[r + 1][c]);
    }
  }

  // ---- 6. Keep only the walls (players don't need r, c or visited) ----
  return grid.map(function (row) {
    return row.map(function (cell) {
      return { top: cell.top, right: cell.right, bottom: cell.bottom, left: cell.left };
    });
  });
}

// Where a player starts a round, in cell units.
// Catchers line up along the top row from the left corner,
// runners along the bottom row from the right corner: as far apart as possible.
// index = 0 for the first catcher (or runner), 1 for the second, ...
function spawnPoint(role, index, rows, cols) {
  const col = index % cols;                 // wrap around if there are lots of players
  if (role === "catcher") {
    return { x: col + 0.5, y: 0.5, angle: Math.PI / 2 };                     // facing down
  }
  return { x: cols - 1 - col + 0.5, y: rows - 0.5, angle: -Math.PI / 2 };    // facing up
}

// How big the maze should be for this many players.
// Gives everyone roughly the same space (~25 cells each), between 6x6 and 21x21.
const CELLS_PER_PLAYER = 25;
const MIN_SIZE = 6;
const MAX_SIZE = 21;
function mazeSizeFor(playerCount) {
  const side = Math.round(Math.sqrt(CELLS_PER_PLAYER * playerCount));
  return Math.max(MIN_SIZE, Math.min(MAX_SIZE, side));
}

// Make these available to other files that require("./maze")
module.exports = { generateMaze, spawnPoint, mazeSizeFor };
