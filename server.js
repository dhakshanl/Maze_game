const express = require("express");
const fs = require("fs");
const path = require("path");
const http = require("http");
const { Server } = require("socket.io");
const { generateMaze, spawnPoint, mazeSizeFor } = require("./maze");
const { updateTags, checkWinner } = require("./rules");
const powers = require("./powers");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const ROUND_MS = 1.5 * 60 * 1000;   // a round lasts 3 minutes
const MAX_JUMP_Z = 0.65;   // highest a jump can go (the page's jump peaks at ~0.6), plus a little slack

app.use(express.static(path.join(__dirname, "public")));
// Let the browser load Three.js from /three/...
app.use("/three", express.static(path.join(__dirname, "node_modules", "three")));

// ---- Characters ----
// Every .glb file in public/models is a character players can pick.
// Drop a new model in that folder and it shows up in the picker.
const MODELS_DIR = path.join(__dirname, "public", "models");
const CHARACTERS = fs.existsSync(MODELS_DIR)
  ? fs.readdirSync(MODELS_DIR).filter(function (f) { return f.endsWith(".glb"); })
      .map(function (f) { return f.slice(0, -4); }).sort()
  : [];

// app.get answers ONE exact path with data we make up on the spot (here, JSON),
// unlike express.static, which hands out files from a folder.
app.get("/characters", function (req, res) {
  res.json(CHARACTERS);
});

// Only accept a character that's really in the list
function cleanCharacter(name) {
  return CHARACTERS.includes(name) ? name : (CHARACTERS[0] || "");
}

// ---- Rooms ----
// code -> { code, maze, players: Map(socketId -> { name }) }
const rooms = new Map();

// A random 4-character code, like "K7QX". Leaves out O/0 and I/1.
function makeCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = "";
    for (let i = 0; i < 4; i++) {
      code += letters[Math.floor(Math.random() * letters.length)];
    }
  } while (rooms.has(code));
  return code;
}

// Never trust input: force it to be text, trim it, limit its length
function cleanName(name) {
  name = String(name || "").trim().slice(0, 12);
  return name || "Player";
}

// Tell everyone in a room who's in it
function sendRoomInfo(room) {
  const players = [];
  for (const [id, p] of room.players) {
    players.push({ id: id, name: p.name, role: p.role, character: p.character });
  }
  io.to(room.code).emit("roomInfo", {
    code: room.code,
    phase: room.phase,
    hostId: room.hostId,
    players: players
  });
}

function joinRoom(socket, room, name, character) {
  room.players.set(socket.id, {
    name: cleanName(name), character: cleanCharacter(character), role: "runner", inRound: false
  });
  socket.join(room.code);
  socket.data.roomCode = room.code;
  sendRoomInfo(room);
  console.log(cleanName(name), "joined room", room.code);
}

io.on("connection", function (socket) {
  console.log("Connected:", socket.id);

  socket.on("create", function (data) {
    if (socket.data.roomCode) return;
    data = data || {};
    const room = {
      code: makeCode(),
      phase: "lobby",
      hostId: socket.id,
      maze: null,
      players: new Map()
    };
    rooms.set(room.code, room);
    joinRoom(socket, room, data.name, data.character);
  });

  socket.on("join", function (data) {
    if (socket.data.roomCode) return;
    data = data || {};
    const code = String(data.roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      socket.emit("joinError", "No room with code " + code);
      return;
    }
    joinRoom(socket, room, data.name, data.character);
  });

  socket.on("chooseRole", function (role) {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.phase !== "lobby") return;
    if (role !== "catcher" && role !== "runner") return;
    room.players.get(socket.id).role = role;
    sendRoomInfo(room);
  });

  socket.on("start", function () {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.phase !== "lobby") return;
    if (room.hostId !== socket.id) return;

    const players = Array.from(room.players.values());
    const catchers = players.filter(function (p) { return p.role === "catcher"; }).length;
    const runners  = players.filter(function (p) { return p.role === "runner"; }).length;
    if (catchers < 1 || runners < 1) return;

    const size = mazeSizeFor(room.players.size);   // fewer players = smaller maze
    room.maze = generateMaze(size, size, 0.1);
    room.phase = "playing";

    const spawns = {};
    let c = 0, r = 0;
    for (const [id, p] of room.players) {
      p.inRound = true;
      if (p.role === "catcher") spawns[id] = spawnPoint("catcher", c++, size, size);
      else                      spawns[id] = spawnPoint("runner",  r++, size, size);
      p.x = spawns[id].x;                 // the server now tracks where everyone is
      p.y = spawns[id].y;
      p.angle = spawns[id].angle;
      p.z = 0;                            // height above the floor (jumping)
      p.frozen = false;
      p.protectedUntil = 0;
    }
    powers.resetPowers(room, Date.now());
    room.endsAt = Date.now() + ROUND_MS;      // runners win if anyone is still free at this time

    io.to(room.code).emit("roundStart", { maze: room.maze, spawns: spawns, timeLeftMs: ROUND_MS });
    sendRoomInfo(room);
    console.log("Round started in room", room.code, "-", room.players.size, "players,", size + "x" + size, "maze");
  });

  socket.on("move", function (data) {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.phase !== "playing" || !data) return;
    const p = room.players.get(socket.id);
    if (!p.inRound || p.frozen) return;                    // frozen players can't move
    if (Date.now() < p.stunnedUntil) return;               // nor can stunned ones
    if (!Number.isFinite(data.x) || !Number.isFinite(data.y)) return;
    p.x = data.x;                                         // remember it for catch checks
    p.y = data.y;
    if (Number.isFinite(data.angle)) p.angle = data.angle; // needed to aim freeze shots
    // Jump height: must be a number, and no higher than a real jump can reach
    p.z = Number.isFinite(data.z) ? Math.max(0, Math.min(MAX_JUMP_Z, data.z)) : 0;
    socket.to(code).emit("playerMoved", {
      id: socket.id,
      x: data.x,
      y: data.y,
      z: p.z,
      angle: data.angle
    });
  });

  // Use the power you're holding (Space on the page)
  socket.on("usePower", function () {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.phase !== "playing") return;
    const p = room.players.get(socket.id);
    const now = Date.now();
    if (!p.inRound || !p.held || p.frozen || now < p.stunnedUntil) return;

    const type = p.held;
    p.held = null;
    socket.emit("holding", { type: null });

    if (type === "sprint") {
      p.sprintUntil = now + powers.SPRINT_MS;
      socket.emit("sprint", { duration: powers.SPRINT_MS });

    } else if (type === "radar") {
      // Every teammate (including you) sees the opponents on their minimap
      for (const [id, mate] of room.players) {
        if (mate.inRound && mate.role === p.role) {
          io.to(id).emit("radar", { duration: powers.RADAR_MS });
        }
      }

    } else if (type === "freeze") {
      const shot = powers.fireShot(room, socket.id, p);
      if (shot.hitId) {
        const target = room.players.get(shot.hitId);
        target.stunnedUntil = now + powers.STUN_MS;
        target.z = 0;                     // stunned mid-jump: they drop (and stop sending moves)
      }
      io.to(room.code).emit("shot", Object.assign({ stunMs: powers.STUN_MS, shooterId: socket.id }, shot));
    }
  });

  socket.on("disconnect", function () {
    console.log("Disconnected:", socket.id);
    const code = socket.data.roomCode;
    if (!code) return;
    const room = rooms.get(code);
    room.players.delete(socket.id);
    socket.to(code).emit("playerLeft", socket.id);
    if (room.players.size === 0) {
      rooms.delete(code);
      console.log("Room", code, "closed (empty)");
    } else {
      if (room.hostId === socket.id) {
        room.hostId = room.players.keys().next().value;
      }
      sendRoomInfo(room);
    }
  });
});

// ---- The tick: run the rules for every playing room, 20 times a second ----
const TICK_MS = 50;
setInterval(function () {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.phase !== "playing") continue;

    const changes = updateTags(room, now);
    for (const change of changes) {
      io.to(room.code).emit("frozen", change);
    }

    // Power-ups: maybe spawn one, then check if anyone walked over one
    const spawned = powers.trySpawnPower(room, now);
    if (spawned) io.to(room.code).emit("powerSpawned", spawned);

    for (const t of powers.checkPickups(room, now)) {
      io.to(room.code).emit("powerTaken", { powerId: t.powerId });   // everyone: remove it
      io.to(t.playerId).emit("holding", { type: t.type });           // only the picker: what they got
    }

    // Time's up with a runner still free: runners win
    if (now >= room.endsAt) {
      endRound(room, "runners");
      continue;
    }

    const winner = checkWinner(room);
    if (winner) endRound(room, winner);
  }
}, TICK_MS);

// Show the result, then go back to the waiting room after 4 seconds
function endRound(room, winner) {
  room.phase = "over";
  io.to(room.code).emit("roundOver", { winner: winner });
  console.log("Round over in room", room.code, "-", winner, "win");

  setTimeout(function () {
    if (!rooms.has(room.code)) return;      // everyone left in the meantime
    room.phase = "lobby";
    for (const p of room.players.values()) p.inRound = false;
    sendRoomInfo(room);
  }, 4000);
}

server.listen(PORT, function () {
  console.log("Server running at http://localhost:" + PORT);

  // Print the address friends on the same Wi-Fi should open
  const os = require("os");
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    if (/vEthernet|VirtualBox|VMware|WSL|Hyper-V/i.test(name)) continue;   // virtual adapters friends can't reach
    for (const a of addresses) {
      if (a.family === "IPv4" && !a.internal) {
        console.log("Friends on the same Wi-Fi open:  http://" + a.address + ":" + PORT + "   (" + name + ")");
      }
    }
  }
});