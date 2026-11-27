// world.js: how the maze LOOKS. An overgrown concrete ruin.
// Everything here is decoration: the game rules never read it.
//
// All textures are painted in code onto <canvas> elements, so there are no
// image files to download. Each surface gets two pictures:
//   map  = its colours
//   bump = a black/white height map (white sticks out, black is sunken),
//          which the lighting uses to fake cracks and bumps without extra geometry.

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// ---------- Seeded random numbers ----------
// Math.random() gives every player different numbers. A *seeded* generator gives
// the same sequence for the same seed, so if we seed it from the maze layout,
// everyone in the room gets the same ivy, rubble and broken walls.
export function makeRandom(seed) {          // "mulberry32": tiny and good enough for visuals
  return function () {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Turn the maze's walls into one number (FNV-1a hash): same maze -> same seed
function hashMaze(grid) {
  let h = 2166136261;
  for (const row of grid) {
    for (const cell of row) {
      const bits = (cell.top ? 1 : 0) | (cell.right ? 2 : 0) | (cell.bottom ? 4 : 0) | (cell.left ? 8 : 0);
      h = Math.imul(h ^ bits, 16777619);
    }
  }
  return h >>> 0;
}

// ---------- Canvas painting helpers ----------
function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function rgba(color, a) {
  return "rgba(" + color[0] + "," + color[1] + "," + color[2] + "," + a + ")";
}

function pick(rand, list) {
  return list[Math.floor(rand() * list.length)];
}

// Soft round blob that fades out at the edge
function blob(g, x, y, r, color, alpha) {
  const grad = g.createRadialGradient(x, y, 0, x, y, r);
  grad.addColorStop(0, rgba(color, alpha));
  grad.addColorStop(1, rgba(color, 0));
  g.fillStyle = grad;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

// For textures that repeat (the floor): anything near an edge is drawn again on
// the opposite side, so the tiles join without a visible seam.
function wrapped(x, y, r, w, h, draw) {
  for (const ox of [-w, 0, w]) {
    for (const oy of [-h, 0, h]) {
      const px = x + ox, py = y + oy;
      if (px + r < 0 || px - r > w || py + r < 0 || py - r > h) continue;
      draw(px, py);
    }
  }
}

// A wandering crack: a random walk that slowly changes direction
function crack(g, hg, rand, x, y, steps) {
  g.beginPath();
  hg.beginPath();
  g.moveTo(x, y);
  hg.moveTo(x, y);
  let a = rand() * Math.PI * 2;
  for (let i = 0; i < steps; i++) {
    a += (rand() - 0.5) * 0.9;
    x += Math.cos(a) * 6;
    y += Math.sin(a) * 6;
    g.lineTo(x, y);
    hg.lineTo(x, y);
  }
  g.strokeStyle = "rgba(28, 26, 22, 0.75)";
  g.lineWidth = 1.5;
  g.stroke();
  hg.strokeStyle = "#000";
  hg.lineWidth = 2.5;
  hg.stroke();
}

// Two textures from one pair of canvases: colours (sRGB) and bumps (raw numbers)
function toTextures(colorCanvas, heightCanvas, anisotropy) {
  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;     // colour pictures are stored in sRGB
  const bump = new THREE.CanvasTexture(heightCanvas);   // heights are plain data: no colour space
  for (const t of [map, bump]) {
    t.anisotropy = anisotropy;               // keeps textures sharp when seen at a low angle
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
  }
  return { map: map, bump: bump };
}

const MOSS = [[74, 92, 40], [58, 78, 34], [96, 110, 52], [66, 84, 30]];

// ---------- Concrete block wall, cracked, streaked and mossy ----------
function paintWall(rand) {
  const W = 512, H = 640;                     // same shape as a wall face (1.1 x 1.4)
  const c = makeCanvas(W, H), g = c.getContext("2d");
  const hc = makeCanvas(W, H), hg = hc.getContext("2d");
  g.fillStyle = "#88857c";
  g.fillRect(0, 0, W, H);
  hg.fillStyle = "#808080";
  hg.fillRect(0, 0, W, H);

  // 1. Uneven old concrete: big faint blotches of darker and lighter grey
  for (let i = 0; i < 70; i++) {
    const shade = rand() < 0.55 ? [58, 56, 50] : [172, 166, 150];
    blob(g, rand() * W, rand() * H, 40 + rand() * 120, shade, 0.12);
  }

  // 2. Rows of blocks with sunken joints, every other row shifted half a block
  const BH = 80, BW = 170;
  for (let row = 0; row * BH < H; row++) {
    const y = row * BH;
    const shift = (row % 2) * BW / 2;
    for (let x = shift - BW; x < W; x += BW) {
      const tint = rand() < 0.5 ? [40, 38, 34] : [190, 184, 168];
      g.fillStyle = rgba(tint, 0.04 + rand() * 0.07);   // each block a slightly different shade
      g.fillRect(x, y, BW, BH);
    }
    g.fillStyle = "rgba(40, 38, 34, 0.55)";
    hg.fillStyle = "#1c1c1c";
    g.fillRect(0, y - 1.5, W, 3);
    hg.fillRect(0, y - 2.5, W, 5);
    for (let x = shift; x < W + BW; x += BW) {
      g.fillRect(x - 1.5, y, 3, BH);
      hg.fillRect(x - 2.5, y, 5, BH);
    }
  }

  // 3. Grain: thousands of tiny specks (rough surface)
  for (let i = 0; i < 9000; i++) {
    const x = rand() * W, y = rand() * H, r = 0.5 + rand() * 1.5;
    const light = rand() < 0.5;
    g.fillStyle = light ? "rgba(200,195,180,0.25)" : "rgba(40,38,34,0.25)";
    g.fillRect(x, y, r, r);
    hg.fillStyle = light ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.12)";
    hg.fillRect(x, y, r, r);
  }

  // 4. Rain streaks running down from the top
  for (let i = 0; i < 26; i++) {
    const x = rand() * W, w = 2 + rand() * 9, len = H * (0.2 + rand() * 0.6);
    const grad = g.createLinearGradient(0, 0, 0, len);
    grad.addColorStop(0, "rgba(38, 36, 30, 0.22)");
    grad.addColorStop(1, "rgba(38, 36, 30, 0)");
    g.fillStyle = grad;
    g.fillRect(x, 0, w, len);
  }

  // 5. Chipped holes showing darker inside
  for (let i = 0; i < 8; i++) {
    const x = rand() * W, y = rand() * H, r = 5 + rand() * 14;
    blob(g, x, y, r, [48, 46, 40], 0.7);
    blob(hg, x, y, r, [0, 0, 0], 0.9);
  }

  // 6. Cracks
  for (let i = 0; i < 6; i++) crack(g, hg, rand, rand() * W, rand() * H, 10 + rand() * 30);

  // 7. Moss: thick near the ground (it's damp there), a few patches up high
  for (let i = 0; i < 160; i++) {
    const x = rand() * W;
    const y = H - Math.pow(rand(), 2) * H * 0.38;        // squared: most of it hugs the bottom
    const r = 10 + rand() * 32;
    blob(g, x, y, r, pick(rand, MOSS), 0.4);
    blob(hg, x, y, r, [255, 255, 255], 0.12);          // moss sits slightly proud of the wall
  }
  for (let i = 0; i < 25; i++) {
    blob(g, rand() * W, Math.pow(rand(), 2) * H * 0.18, 8 + rand() * 26, pick(rand, MOSS), 0.35);
  }
  for (let i = 0; i < 1500; i++) {                     // fuzzy moss specks
    const y = H - Math.pow(rand(), 1.5) * H * 0.45;
    g.fillStyle = rgba(pick(rand, MOSS), 0.5);
    g.fillRect(rand() * W, y, 2, 2);
  }
  return { color: c, height: hc };
}

// ---------- Dirt floor with broken flagstones, gravel and grass (repeats) ----------
function paintFloor(rand) {
  const S = 512;                               // one tile = 2 x 2 maze cells
  const c = makeCanvas(S, S), g = c.getContext("2d");
  const hc = makeCanvas(S, S), hg = hc.getContext("2d");
  g.fillStyle = "#5a5040";
  g.fillRect(0, 0, S, S);
  hg.fillStyle = "#606060";
  hg.fillRect(0, 0, S, S);

  // 1. Patches of darker earth, lighter dust and green
  const earth = [[62, 52, 38], [120, 108, 86], [70, 85, 40], [48, 42, 32]];
  for (let i = 0; i < 90; i++) {
    const x = rand() * S, y = rand() * S, r = 30 + rand() * 90, col = pick(rand, earth);
    wrapped(x, y, r, S, S, function (px, py) { blob(g, px, py, r, col, 0.2); });
  }

  // 2. Old flagstones, tilted and broken, half buried
  for (let i = 0; i < 7; i++) {
    const x = rand() * S, y = rand() * S;
    const w = 70 + rand() * 80, h = 60 + rand() * 60, rot = (rand() - 0.5) * 0.5;
    const corners = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]
      .map(function (p) { return [p[0] + (rand() - 0.5) * 18, p[1] + (rand() - 0.5) * 18]; });
    const shade = 100 + rand() * 30;
    wrapped(x, y, Math.max(w, h), S, S, function (px, py) {
      for (const [ctx, fill, stroke] of [[g, "rgb(" + shade + "," + (shade - 4) + "," + (shade - 12) + ")", "rgba(30,26,20,0.8)"],
                                         [hg, "#b0b0b0", "#202020"]]) {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(rot);
        ctx.beginPath();
        corners.forEach(function (p, k) { k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); });
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = stroke;
        ctx.stroke();
        ctx.restore();
      }
    });
  }

  // 3. Dirt washed back over the stones
  for (let i = 0; i < 50; i++) {
    const x = rand() * S, y = rand() * S, r = 15 + rand() * 40;
    wrapped(x, y, r, S, S, function (px, py) { blob(g, px, py, r, [84, 72, 54], 0.35); });
  }

  // 4. Gravel
  const stones = [[140, 132, 118], [96, 88, 74], [170, 160, 140], [70, 64, 54]];
  for (let i = 0; i < 3500; i++) {
    const x = rand() * S, y = rand() * S, r = 0.5 + Math.pow(rand(), 2) * 2;   // mostly tiny, a few bigger
    g.fillStyle = rgba(pick(rand, stones), 0.4 + rand() * 0.4);
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    hg.fillStyle = "rgba(255,255,255,0.15)";
    hg.beginPath();
    hg.arc(x, y, r, 0, Math.PI * 2);
    hg.fill();
  }

  // 5. Little dabs of grass
  for (let i = 0; i < 700; i++) {
    const x = rand() * S, y = rand() * S;
    g.strokeStyle = rgba(pick(rand, MOSS), 0.7);
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (rand() - 0.5) * 6, y - 3 - rand() * 6);
    g.stroke();
  }
  return { color: c, height: hc };
}

// ---------- Grass tuft (blades on a see-through background) ----------
function paintGrass(rand) {
  const S = 128;
  const c = makeCanvas(S, S), g = c.getContext("2d");
  const greens = [[88, 112, 44], [110, 130, 56], [70, 92, 36], [130, 140, 70], [96, 100, 50]];
  for (let i = 0; i < 34; i++) {
    const x = 12 + rand() * (S - 24);
    const tipX = x + (rand() - 0.5) * 50, tipY = S - (50 + rand() * 76);
    const w = 2 + rand() * 3;
    g.fillStyle = rgba(pick(rand, greens), 1);
    g.beginPath();                              // a thin curved triangle: wide at the root, pointed tip
    g.moveTo(x - w, S);
    g.quadraticCurveTo(x, (S + tipY) / 2, tipX, tipY);
    g.quadraticCurveTo(x, (S + tipY) / 2, x + w, S);
    g.fill();
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

// ---------- Ivy hanging down a wall ----------
function paintIvy(rand) {
  const S = 256;
  const c = makeCanvas(S, S), g = c.getContext("2d");
  const leaves = [[52, 84, 30], [70, 104, 38], [44, 70, 26], [86, 116, 46], [60, 92, 32]];
  for (let s = 0; s < 7; s++) {
    let x = 20 + rand() * (S - 40), y = 0;
    const len = S * (0.4 + rand() * 0.6);
    g.strokeStyle = "rgba(70, 56, 34, 0.9)";   // the woody stem
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x, y);
    const points = [];
    while (y < len) {
      x += (rand() - 0.5) * 10;
      y += 6;
      g.lineTo(x, y);
      points.push([x, y]);
    }
    g.stroke();
    for (const [px, py] of points) {            // leaves along the stem, thicker near the top
      const count = py < len * 0.4 ? 3 : 1;
      for (let k = 0; k < count; k++) {
        if (rand() < 0.25) continue;
        const size = 6 + rand() * 7;
        g.save();
        g.translate(px + (rand() - 0.5) * 22, py + (rand() - 0.5) * 10);
        g.rotate(rand() * Math.PI * 2);
        g.fillStyle = rgba(pick(rand, leaves), 1);
        g.beginPath();
        g.ellipse(0, 0, size, size * 0.62, 0, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = "rgba(30, 50, 18, 0.8)"; // the darker vein down the middle
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(-size, 0);
        g.lineTo(size, 0);
        g.stroke();
        g.restore();
      }
    }
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

// A soft round dot, for dust specks
function paintDot() {
  const c = makeCanvas(32, 32), g = c.getContext("2d");
  blob(g, 16, 16, 16, [255, 255, 255], 1);
  return new THREE.CanvasTexture(c);
}

// ---------- Atmosphere: renderer settings, sky, haze, sun, dust ----------
export const HAZE_COLOR = 0xa8a48c;    // warm dusty haze: distant corridors fade into this
const SUN_DIR = new THREE.Vector3(-0.55, 0.62, -0.42).normalize();   // a lowish afternoon sun

export function setupAtmosphere(scene, renderer, isTouch) {
  // Phones have very dense screens: drawing every pixel would be slow, so cap it
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouch ? 1.5 : 2));
  // Tone mapping squeezes bright light into the screen's range the way a camera
  // does, so sunlit surfaces glow instead of turning into flat white.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;        // filtered (smoothed) shadow edges

  scene.background = new THREE.Color(HAZE_COLOR);
  scene.fog = new THREE.Fog(HAZE_COLOR, 1, 5.5);       // same distances as before: you still can't see far

  // Sky: a huge ball around the camera, painted on the inside with a gradient.
  // fog: false, so it isn't hidden by the haze.
  const skyCanvas = makeCanvas(4, 256), sg = skyCanvas.getContext("2d");
  const grad = sg.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, "#5d7890");      // deep blue overhead
  grad.addColorStop(0.35, "#93a6ac");
  grad.addColorStop(0.5, "#" + HAZE_COLOR.toString(16));   // horizon = the fog colour, so walls melt into it
  grad.addColorStop(1, "#7d7764");
  sg.fillStyle = grad;
  sg.fillRect(0, 0, 4, 256);
  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(30, 32, 16),
    new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false })
  );
  sky.renderOrder = -1;                  // draw it first, behind everything
  scene.add(sky);

  // Light: sky-blue from above, earthy bounce from below, plus a warm sun that casts shadows
  scene.add(new THREE.HemisphereLight(0xc4d0d6, 0x4a4030, 1.1));
  const sun = new THREE.DirectionalLight(0xffe0b0, 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(isTouch ? 1024 : 2048, isTouch ? 1024 : 2048);
  sun.shadow.bias = -0.0005;             // stops "shadow acne" (stripes where a surface shadows itself)
  // normalBias shrinks shadow casters slightly. Too much, and our thin (0.1) walls
  // open slits at the corners that light leaks through, so keep it tiny.
  sun.shadow.normalBias = 0.004;
  scene.add(sun);
  scene.add(sun.target);

  // Dust: a few hundred specks floating in the sunlight, in a box that follows the camera
  const DUST = 350, BOX = 4, BOX_H = 1.4;
  const offsets = new Float32Array(DUST * 3);   // where each speck sits inside the box
  for (let i = 0; i < DUST; i++) {
    offsets[i * 3] = Math.random() * BOX;
    offsets[i * 3 + 1] = Math.random() * BOX_H;
    offsets[i * 3 + 2] = Math.random() * BOX;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(DUST * 3), 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
    map: paintDot(), color: 0xfff0d0, size: 0.012, transparent: true, opacity: 0.55,
    depthWrite: false, blending: THREE.AdditiveBlending
  }));
  dust.frustumCulled = false;            // it moves with the camera, so never skip drawing it
  scene.add(dust);

  // Called every frame
  function update(camera, t) {
    sky.position.copy(camera.position);
    const pos = dustGeo.attributes.position.array;
    for (let i = 0; i < DUST; i++) {
      // drift slowly (a light breeze plus a wobble), wrapping around inside the box
      const ox = offsets[i * 3] + t * 0.05 + Math.sin(t * 0.7 + i) * 0.05;
      const oy = offsets[i * 3 + 1] + Math.sin(t * 0.5 + i * 1.3) * 0.04;
      const oz = offsets[i * 3 + 2] + t * 0.02;
      // ((v - cam) mod BOX) keeps every speck within half a box of the camera
      pos[i * 3]     = camera.position.x + (((ox - camera.position.x) % BOX) + BOX) % BOX - BOX / 2;
      pos[i * 3 + 1] = ((oy % BOX_H) + BOX_H) % BOX_H;
      pos[i * 3 + 2] = camera.position.z + (((oz - camera.position.z) % BOX) + BOX) % BOX - BOX / 2;
    }
    dustGeo.attributes.position.needsUpdate = true;
  }

  return { sun: sun, update: update };
}

// Aim the sun at the middle of the maze and make its shadow box cover the whole maze
function fitSun(sun, rows, cols) {
  const cx = cols / 2, cz = rows / 2;
  const R = Math.hypot(rows, cols) / 2 + 1;
  sun.target.position.set(cx, 0, cz);
  sun.position.set(cx + SUN_DIR.x * 25, SUN_DIR.y * 25, cz + SUN_DIR.z * 25);
  const cam = sun.shadow.camera;
  cam.left = -R;
  cam.right = R;
  cam.top = R;
  cam.bottom = -R;
  cam.near = 1;
  cam.far = 60;
  cam.updateProjectionMatrix();
}

// ---------- Materials (painted once, when the page loads) ----------
let materials = null;
function getMaterials(anisotropy) {
  if (materials) return materials;
  const rand = makeRandom(12345);
  const walls = [];
  for (let i = 0; i < 4; i++) {            // 4 different-looking walls, so it doesn't look copy-pasted
    const painted = paintWall(rand);
    const tex = toTextures(painted.color, painted.height, anisotropy);
    walls.push(new THREE.MeshStandardMaterial({
      map: tex.map, bumpMap: tex.bump, bumpScale: 1.5, roughness: 0.95, metalness: 0
    }));
  }
  const floorPainted = paintFloor(rand);
  const floorTex = toTextures(floorPainted.color, floorPainted.height, anisotropy);
  materials = {
    walls: walls,
    floor: new THREE.MeshStandardMaterial({
      map: floorTex.map, bumpMap: floorTex.bump, bumpScale: 1, roughness: 1, metalness: 0
    }),
    floorTextures: [floorTex.map, floorTex.bump],
    // alphaTest: pixels that are mostly see-through are cut out completely
    grass: new THREE.MeshStandardMaterial({
      map: paintGrass(rand), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1
    }),
    ivy: new THREE.MeshStandardMaterial({
      map: paintIvy(rand), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9,
      polygonOffset: true, polygonOffsetFactor: -2   // drawn just in front of the wall, no flicker
    }),
    rock: new THREE.MeshStandardMaterial({ color: 0x8a857a, roughness: 1, flatShading: true })
  };
  return materials;
}

// Shared shapes
const grassGeo = (function () {
  // Two crossed planes, so a tuft looks full from every side. Origin at the base.
  const a = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const b = a.clone().rotateY(Math.PI / 2);
  return mergeGeometries([a, b]);
})();
const ivyGeo = new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0);   // origin at the top edge: it hangs down
const rockGeo = new THREE.DodecahedronGeometry(1, 0);

// Build many copies of one shape as ONE object (an InstancedMesh): one draw call
// for hundreds of walls instead of hundreds of draw calls. Much faster, which matters on phones.
function instanced(geo, material, matrices) {
  const mesh = new THREE.InstancedMesh(geo, material, matrices.length);
  matrices.forEach(function (m, i) { mesh.setMatrixAt(i, m); });
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

let wallShapes = null;

// ---------- Build the ruin for one maze ----------
// solidGroup: walls + floor (the camera collides with these)
// decorGroup: grass, ivy, rubble (the camera ignores these)
export function buildRuins(o) {
  const { grid, rows, cols, solidGroup, decorGroup, wallHeight, wallThick, sun, renderer } = o;
  const mats = getMaterials(renderer.capabilities.getMaxAnisotropy());
  for (const group of [solidGroup, decorGroup]) {
    for (const child of group.children) if (child.isInstancedMesh) child.dispose();
    group.clear();
  }
  const rand = makeRandom(hashMaze(grid));
  const dummy = new THREE.Object3D();        // a helper we move around to build matrices
  function matrix(x, y, z, sx, sy, sz, rotY) {
    dummy.position.set(x, y, z);
    dummy.scale.set(sx, sy, sz);
    dummy.rotation.set(0, rotY || 0, 0);
    dummy.updateMatrix();
    return dummy.matrix.clone();
  }

  // Floor: the tile is 2x2 cells, so repeat it cols/2 x rows/2 times
  for (const t of mats.floorTextures) t.repeat.set(cols / 2, rows / 2);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(cols, rows), mats.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(cols / 2, 0, rows / 2);
  floor.receiveShadow = true;
  solidGroup.add(floor);

  // Each wall is shared by two cells, so only list each one once:
  // every cell's top + left wall, plus the far right and bottom edges.
  const walls = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cell = grid[r][c];
      if (cell.top)                      walls.push({ x: c + 0.5, z: r,       alongX: true });
      if (cell.left)                     walls.push({ x: c,       z: r + 0.5, alongX: false });
      if (r === rows - 1 && cell.bottom) walls.push({ x: c + 0.5, z: r + 1,   alongX: true });
      if (c === cols - 1 && cell.right)  walls.push({ x: c + 1,   z: r + 0.5, alongX: false });
    }
  }

  // Walls, grouped by look (4 materials) and direction (2 shapes)
  if (!wallShapes) {                          // made once, reused every round
    wallShapes = {
      x: new THREE.BoxGeometry(1 + wallThick, wallHeight, wallThick),
      z: new THREE.BoxGeometry(wallThick, wallHeight, 1 + wallThick),
      pillar: new THREE.BoxGeometry(wallThick * 1.4, 1, wallThick * 1.4).translate(0, 0.5, 0)   // origin at the base
    };
  }
  const geoX = wallShapes.x, geoZ = wallShapes.z;
  const buckets = mats.walls.map(function () { return { x: [], z: [] }; });
  for (const w of walls) {
    // A quarter of the walls have crumbled a bit lower (still far too tall to see over)
    w.h = rand() < 0.25 ? wallHeight * (0.78 + rand() * 0.17) : wallHeight;
    const m = matrix(w.x, w.h / 2, w.z, 1, w.h / wallHeight, 1);
    buckets[Math.floor(rand() * buckets.length)][w.alongX ? "x" : "z"].push(m);
  }
  buckets.forEach(function (b, i) {
    for (const [list, geo] of [[b.x, geoX], [b.z, geoZ]]) {
      if (list.length === 0) continue;
      const mesh = instanced(geo, mats.walls[i], list);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      solidGroup.add(mesh);
    }
  });

  // Pillars at every corner where walls meet. They seal the seams between
  // walls (no light leaking through) and look like the posts of an old building.
  const cornerHeight = new Map();            // "x,z" -> tallest wall touching that corner
  function touch(x, z, h) {
    const key = x + "," + z;
    cornerHeight.set(key, Math.max(cornerHeight.get(key) || 0, h));
  }
  for (const w of walls) {
    if (w.alongX) { touch(w.x - 0.5, w.z, w.h); touch(w.x + 0.5, w.z, w.h); }
    else          { touch(w.x, w.z - 0.5, w.h); touch(w.x, w.z + 0.5, w.h); }
  }
  const pillars = [];
  for (const [key, h] of cornerHeight) {
    const [x, z] = key.split(",").map(Number);
    pillars.push(matrix(x, 0, z, 1, h + 0.03, 1));   // a little taller than its walls
  }
  const pillarMesh = instanced(wallShapes.pillar, mats.walls[0], pillars);
  pillarMesh.castShadow = true;
  pillarMesh.receiveShadow = true;
  solidGroup.add(pillarMesh);

  // Overgrowth along both faces of each wall (skip faces outside the maze)
  const inside = function (x, z) { return x > 0 && x < cols && z > 0 && z < rows; };
  const grass = [], ivy = [], rocks = [];
  for (const w of walls) {
    for (const side of [-1, 1]) {
      const off = wallThick / 2;
      // a point on this face, t along the wall, d out from it
      const at = function (t, d) {
        return w.alongX ? [w.x + t, w.z + side * (off + d)] : [w.x + side * (off + d), w.z + t];
      };
      if (!inside(...at(0, 0.1))) continue;

      const tufts = Math.floor(rand() * 4);
      for (let i = 0; i < tufts; i++) {
        const [x, z] = at(rand() - 0.5, 0.015 + rand() * 0.05);
        const s = 0.1 + rand() * 0.18;
        grass.push(matrix(x, 0, z, s * 1.3, s, s * 1.3, rand() * Math.PI));
      }

      if (rand() < 0.28) {
        const width = 0.3 + rand() * 0.6, height = (0.3 + rand() * 0.7) * w.h;
        const [x, z] = at((rand() - 0.5) * (1 - width), 0.004);
        // planes face +z; turn it to face out from this side of the wall
        const rotY = w.alongX ? (side > 0 ? 0 : Math.PI) : (side > 0 ? Math.PI / 2 : -Math.PI / 2);
        ivy.push(matrix(x, w.h, z, width, height, 1, rotY));
      }

      if (rand() < 0.15) {
        const n = 1 + Math.floor(rand() * 3);
        for (let i = 0; i < n; i++) {
          const [x, z] = at(rand() - 0.5, 0.02 + rand() * 0.06);
          const s = 0.015 + rand() * 0.035;
          rocks.push(matrix(x, s * 0.3, z, s * (1 + rand()), s, s * (1 + rand()), rand() * Math.PI));
        }
      }
    }
  }
  // A few tufts out in the open too
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (rand() < 0.35) {
        const s = 0.06 + rand() * 0.1;
        grass.push(matrix(c + 0.15 + rand() * 0.7, 0, r + 0.15 + rand() * 0.7, s * 1.3, s, s * 1.3, rand() * Math.PI));
      }
    }
  }

  if (grass.length) {
    const m = instanced(grassGeo, mats.grass, grass);
    m.receiveShadow = true;
    decorGroup.add(m);
  }
  if (ivy.length) {
    const m = instanced(ivyGeo, mats.ivy, ivy);
    m.receiveShadow = true;
    decorGroup.add(m);
  }
  if (rocks.length) {
    const m = instanced(rockGeo, mats.rock, rocks);
    m.castShadow = true;
    m.receiveShadow = true;
    decorGroup.add(m);
  }

  fitSun(sun, rows, cols);
}
