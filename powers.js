// powers.js: power-ups, run by the SERVER.
// Spawning at random times/places, picking up, and using them.

const { wallBetween } = require("./maze");

const TYPES = ["sprint", "freeze", "radar"];

const MAX_ON_MAP = 5;            // never more than this many lying around
const FIRST_SPAWN_MS = [4000, 8000];     // first one appears 4-8 s into the round
const NEXT_SPAWN_MS  = [8000, 16000];    // then one every 8-16 s
const MIN_SPAWN_DIST = 3;        // cells away from every player, so nobody gets one for free
const PICKUP_DIST = 0.35;        // how close you must walk to grab one

const SPRINT_MS = 5000;          // sprint lasts 5 s (the page applies the +50% speed)
const STUN_MS = 3000;            // freeze shot stuns for 3 s
const RADAR_MS = 3000;           // radar shows opponents for 3 s
const SHOT_LENGTH = 1;           // the freeze blast fills a 1 x 1 cell cube in front of you
const SHOT_WIDTH = 1;
const PLAYER_RADIUS = 0.12;      // counts as inside if any part of the body is in the cube
const SHOT_DODGE_HEIGHT = 0.2;   // the blast is at body height: jump above this and it passes under you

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

// Freeze blast: hits the nearest opponent inside a 1-cell cube of space
// directly in front of the shooter (not through walls, not if they jump over it).
//
//            ┌──────────┐  ← SHOT_LENGTH ahead
//            │  hit box │
//            │    ↑     │  SHOT_WIDTH wide
//            └────●─────┘  ← shooter
//
// Returns { x, y, angle, hitId } (hitId is null on a miss).
function fireShot(room, shooterId, shooter) {
  const fx = Math.cos(shooter.angle), fy = Math.sin(shooter.angle);   // forward
  let best = null, bestAhead = Infinity;

  for (const [id, p] of room.players) {
    if (id === shooterId || !p.inRound || p.role === shooter.role) continue;   // opponents only
    if ((p.z || 0) > SHOT_DODGE_HEIGHT) continue;      // jumping over the blast dodges it

    // Where is this player relative to us? "ahead" along our facing,
    // "across" sideways from that line.
    const rx = p.x - shooter.x, ry = p.y - shooter.y;
    const ahead = rx * fx + ry * fy;
    const across = -rx * fy + ry * fx;
    const inBox = ahead > 0 && ahead <= SHOT_LENGTH + PLAYER_RADIUS &&
                  Math.abs(across) <= SHOT_WIDTH / 2 + PLAYER_RADIUS;
    if (!inBox || wallBetween(room.maze, shooter, p)) continue;

    if (ahead < bestAhead) {                            // nearest one wins
      best = id;
      bestAhead = ahead;
    }
  }
  return { x: shooter.x, y: shooter.y, angle: shooter.angle, hitId: best };
}

module.exports = {
  resetPowers, trySpawnPower, checkPickups, fireShot,
  SPRINT_MS, STUN_MS, RADAR_MS
};
