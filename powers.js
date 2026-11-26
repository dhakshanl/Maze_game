// powers.js: power-ups, run by the SERVER.
// Spawning at random times/places, picking up, and using them.

const TYPES = ["sprint", "freeze", "radar"];

const MAX_ON_MAP = 3;            // never more than this many lying around
const FIRST_SPAWN_MS = [10000, 20000];   // first one appears 10-20 s into the round
const NEXT_SPAWN_MS  = [20000, 40000];   // then one every 20-40 s
const MIN_SPAWN_DIST = 3;        // cells away from every player, so nobody gets one for free
const PICKUP_DIST = 0.35;        // how close you must walk to grab one

const SPRINT_MS = 5000;          // sprint lasts 5 s (the page applies the +50% speed)
const STUN_MS = 3000;            // freeze shot stuns for 3 s
const RADAR_MS = 3000;           // radar shows opponents for 3 s
const SHOT_RANGE = 8;            // cells
const SHOT_HIT_DIST = 0.2;       // how close the bolt must pass to a player's centre
const SHOT_DODGE_HEIGHT = 0.2;   // the bolt flies at body height: jump above this and it passes under you

let nextPowerId = 1;

function randomBetween([min, max]) {
  return min + Math.random() * (max - min);
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// Called when a round starts
function resetPowers(room, now) {
  room.powers = [];                                      // [{ id, type, x, y }]
  room.nextPowerAt = now + randomBetween(FIRST_SPAWN_MS);
  for (const p of room.players.values()) {
    p.held = null;           // the power this player is carrying, or null
    p.sprintUntil = 0;
    p.stunnedUntil = 0;
  }
}

// Maybe spawn a power-up. Returns the new power, or null.
function trySpawnPower(room, now) {
  if (now < room.nextPowerAt) return null;
  room.nextPowerAt = now + randomBetween(NEXT_SPAWN_MS);
  if (room.powers.length >= MAX_ON_MAP) return null;

  const rows = room.maze.length, cols = room.maze[0].length;
  const players = Array.from(room.players.values()).filter(function (p) { return p.inRound; });

  // Try random cells until one is far enough from everyone (give up after 50 tries)
  for (let tries = 0; tries < 50; tries++) {
    const spot = {
      x: Math.floor(Math.random() * cols) + 0.5,
      y: Math.floor(Math.random() * rows) + 0.5
    };
    const tooClose = players.some(function (p) { return distance(p, spot) < MIN_SPAWN_DIST; }) ||
                     room.powers.some(function (w) { return w.x === spot.x && w.y === spot.y; });
    if (tooClose) continue;

    const power = { id: nextPowerId++, type: TYPES[Math.floor(Math.random() * TYPES.length)],
                    x: spot.x, y: spot.y };
    room.powers.push(power);
    return power;
  }
  return null;
}

// Anyone (free, not already holding one) standing on a power picks it up.
// Returns [{ powerId, playerId, type }].
function checkPickups(room, now) {
  const taken = [];
  for (const [id, p] of room.players) {
    if (!p.inRound || p.frozen || p.held || now < p.stunnedUntil) continue;
    const i = room.powers.findIndex(function (w) { return distance(p, w) < PICKUP_DIST; });
    if (i === -1) continue;
    const power = room.powers[i];
    room.powers.splice(i, 1);                 // remove it from the map
    p.held = power.type;
    taken.push({ powerId: power.id, playerId: id, type: power.type });
  }
  return taken;
}

// Is there a wall between two neighbouring (or diagonal) cells?
function blocked(maze, r1, c1, r2, c2) {
  if (r1 === r2 && c1 === c2) return false;
  if (r1 !== r2 && c1 !== c2) {
    // Diagonal step (crossing exactly at a corner): there are two ways round
    // the corner. It's blocked only if BOTH ways are blocked.
    const wayA = blocked(maze, r1, c1, r1, c2) || blocked(maze, r1, c2, r2, c2);
    const wayB = blocked(maze, r1, c1, r2, c1) || blocked(maze, r2, c1, r2, c2);
    return wayA && wayB;
  }
  if (c2 === c1 + 1) return maze[r1][c1].right;
  if (c2 === c1 - 1) return maze[r1][c1].left;
  if (r2 === r1 + 1) return maze[r1][c1].bottom;
  return maze[r1][c1].top;
}

// Fire a freeze bolt from the shooter, straight ahead, until it hits
// a wall, an opponent, or runs out of range.
// Returns { x1, y1, x2, y2, hitId } (hitId is null on a miss).
function fireShot(room, shooterId, shooter) {
  const STEP = 0.05;
  const dx = Math.cos(shooter.angle), dy = Math.sin(shooter.angle);
  let x = shooter.x, y = shooter.y;
  const rows = room.maze.length, cols = room.maze[0].length;

  for (let travelled = 0; travelled < SHOT_RANGE; travelled += STEP) {
    const nx = x + dx * STEP, ny = y + dy * STEP;
    const r1 = Math.floor(y), c1 = Math.floor(x), r2 = Math.floor(ny), c2 = Math.floor(nx);
    if (r2 < 0 || r2 >= rows || c2 < 0 || c2 >= cols || blocked(room.maze, r1, c1, r2, c2)) break;
    x = nx; y = ny;

    for (const [id, p] of room.players) {
      if (id === shooterId || !p.inRound || p.role === shooter.role) continue;   // opponents only
      if ((p.z || 0) > SHOT_DODGE_HEIGHT) continue;   // jumping over the bolt dodges it
      if (Math.hypot(p.x - x, p.y - y) < SHOT_HIT_DIST) {
        return { x1: shooter.x, y1: shooter.y, x2: x, y2: y, hitId: id };
      }
    }
  }
  return { x1: shooter.x, y1: shooter.y, x2: x, y2: y, hitId: null };
}

module.exports = {
  resetPowers, trySpawnPower, checkPickups, fireShot,
  SPRINT_MS, STUN_MS, RADAR_MS
};
