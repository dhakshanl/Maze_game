// rules.js: the chase rules, run by the SERVER every tick.
// Catching, freezing, rescuing, and deciding who won.

const { wallBetween } = require("./maze");

const CATCH_DIST = 0.32;          // centre-to-centre, in cells (bodies are 0.24 wide, plus a bit of slack)
const RESCUE_PROTECTION_MS = 2000; // a rescued runner can't be re-frozen for 2 seconds
const BODY_HEIGHT = 0.24;         // a character is 0.24 tall: jump higher than this to clear someone

// Do two characters overlap in height? (z = how high each one is jumping)
// If one is jumping clear over the other, they don't touch.
function heightsOverlap(a, b) {
  return Math.abs((a.z || 0) - (b.z || 0)) < BODY_HEIGHT;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// Players taking part in the current round, split into teams.
// Returns arrays of [id, player] pairs.
function teams(room) {
  const catchers = [];
  const runners = [];
  for (const [id, p] of room.players) {
    if (!p.inRound) continue;
    if (p.role === "catcher") catchers.push([id, p]);
    else runners.push([id, p]);
  }
  return { catchers, runners };
}

// Check every touch. Changes players' `frozen` flags and returns what changed,
// e.g. [{ id: "abc", frozen: true }], so the server can tell everyone.
function updateTags(room, now) {
  const { catchers, runners } = teams(room);
  const changes = [];

  // Catcher touches a free, unprotected runner -> frozen
  // (a catcher stunned by a freeze shot can't catch anyone until it wears off)
  for (const [, catcher] of catchers) {
    if (now < (catcher.stunnedUntil || 0)) continue;
    for (const [runnerId, runner] of runners) {
      if (runner.frozen || now < runner.protectedUntil) continue;
      if (distance(catcher, runner) < CATCH_DIST && heightsOverlap(catcher, runner) &&
          !wallBetween(room.maze, catcher, runner)) {        // no catching through walls
        runner.frozen = true;
        runner.z = 0;            // frozen mid-jump: they drop (and stop sending moves)
        changes.push({ id: runnerId, frozen: true });
      }
    }
  }

  // Free runner touches a frozen runner -> rescued
  for (const [, rescuer] of runners) {
    if (rescuer.frozen) continue;
    for (const [frozenId, frozen] of runners) {
      if (!frozen.frozen) continue;
      if (distance(rescuer, frozen) < CATCH_DIST && !wallBetween(room.maze, rescuer, frozen)) {
        frozen.frozen = false;
        frozen.protectedUntil = now + RESCUE_PROTECTION_MS;
        changes.push({ id: frozenId, frozen: false });
      }
    }
  }

  return changes;
}

// "catchers", "runners", or null if the round goes on.
function checkWinner(room) {
  const { catchers, runners } = teams(room);
  if (catchers.length === 0) return "runners";   // all catchers left
  if (runners.length === 0) return "catchers";   // all runners left
  if (runners.every(function ([, r]) { return r.frozen; })) return "catchers";
  return null;
}

module.exports = { updateTags, checkWinner };
