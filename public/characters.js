// characters.js: rigged, animated 3D characters (loaded from public/models/*.glb).
//
// A "rigged" model has a skeleton: bones that the mesh's vertices are attached to.
// An animation clip is just a recording of how each bone moves over time. An
// AnimationMixer plays clips on one model, and can fade smoothly from one to another.

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";

export const CHAR_HEIGHT = 0.3;   // in cells. Every model is scaled to this height, whatever its size.

// The server lists whatever .glb files are in public/models (see GET /characters in server.js)
let listPromise = null;
export function getCharacterList() {
  if (!listPromise) {
    listPromise = fetch("/characters")
      .then(function (r) { return r.json(); })
      .catch(function () { return []; });
  }
  return listPromise;
}

// "Female_Adventurer" -> "Adventurer ♀", "Male_King" -> "King ♂"
export function displayName(id) {
  const m = /^(Female|Male)_(.+)$/.exec(id || "");
  if (!m) return id || "";
  return m[2] + (m[1] === "Female" ? " ♀" : " ♂");
}

// Load each model file only once. Every player using it gets a clone.
const loader = new GLTFLoader();
const cache = {};    // name -> Promise<{ scene, animations, scale, minY }>
function loadModel(name) {
  if (!cache[name]) {
    cache[name] = loader.loadAsync("/models/" + encodeURIComponent(name) + ".glb").then(function (gltf) {
      gltf.scene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(gltf.scene);
      return {
        scene: gltf.scene,
        animations: gltf.animations,
        scale: CHAR_HEIGHT / (box.max.y - box.min.y),   // shrink it to CHAR_HEIGHT tall
        minY: box.min.y                                 // so we can stand its feet on the floor
      };
    });
  }
  return cache[name];
}

// Which animation fits what the player is doing right now?
export function chooseAnimation(s) {
  if (s.stunned) return "HitRecieve";      // (that's how the pack spells it)
  if (s.sliding) return "Roll";
  if (s.speed > 0.9 || s.z > 0.02) return "Run";
  if (s.speed > 0.12) return "Walk";
  return "Idle";
}

const ICE = new THREE.Color(0x2b86c4);

export class Character {
  constructor(name) {
    this.name = name;
    this.root = new THREE.Group();   // the game moves and turns this. "Forward" is +x, like before.
    this.mixer = null;
    this.actions = {};
    this.current = null;             // the action playing now
    this.wanted = "Idle";
    this.oneShot = null;             // a punch etc. playing over everything else
    this.frozen = false;
    this.materials = [];

    // Team ring: a glowing circle on the floor under the player. Characters can
    // look alike, so this is what tells catchers and runners apart.
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.09, 0.125, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false })
    );
    this.ring.position.y = 0.004;
    this.root.add(this.ring);

    const self = this;
    this.ready = loadModel(name).then(function (src) { self.build(src); })
      .catch(function () { self.buildFallback(); });
  }

  build(src) {
    if (this.disposed) return;
    // SkeletonUtils.clone copies the bones too. A plain .clone() would share one
    // skeleton, so every player would move in exactly the same pose.
    const model = cloneSkinned(src.scene);
    model.scale.setScalar(src.scale);
    model.position.y = -src.minY * src.scale;      // feet on the floor
    model.rotation.y = Math.PI / 2;                // glTF characters face +z; turn them to face +x
    const self = this;
    model.traverse(function (o) {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;                    // skinned meshes' bounds don't follow the animation
      o.material = o.material.clone();            // own copy, so tinting one player doesn't tint all
      self.materials.push(o.material);
    });
    this.root.add(model);

    this.mixer = new THREE.AnimationMixer(model);
    for (const clip of src.animations) this.actions[clip.name] = this.mixer.clipAction(clip);
    for (const name of ["HitRecieve", "Punch_Right", "Wave"]) {
      const a = this.actions[name];
      if (a) {                                    // these play once and hold their last pose
        a.setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = true;
      }
    }
    if (this.actions.Roll) this.actions.Roll.setDuration(0.6);   // fit the roll to our 0.6 s slide
    this.mixer.addEventListener("finished", function (e) {
      if (e.action === self.oneShot) {            // punch done: back to whatever we were doing
        self.oneShot = null;
        self.fadeTo(self.wanted);
      }
    });
    this.fadeTo(this.wanted);
    this.setFrozen(this.frozen);
  }

  // If a model file is missing, show a plain capsule rather than nothing
  buildFallback() {
    const mat = new THREE.MeshStandardMaterial({ color: 0xbbbbbb });
    this.materials.push(mat);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, CHAR_HEIGHT - 0.14, 4, 12), mat);
    body.position.y = CHAR_HEIGHT / 2;
    body.castShadow = true;
    this.root.add(body);
  }

  // Cross-fade from the current animation to another one
  fadeTo(name, fade) {
    const next = this.actions[name] || this.actions.Idle;
    if (!next || next === this.current) return;
    next.reset().fadeIn(fade === undefined ? 0.15 : fade).play();
    if (this.current) this.current.fadeOut(fade === undefined ? 0.15 : fade);
    this.current = next;
  }

  // Called every frame with what the player is doing
  setState(state, speed) {
    this.wanted = state;
    if (!this.oneShot) this.fadeTo(state);
    // Run faster or slower to match how fast we're actually moving (2 = normal speed)
    if (this.actions.Run) this.actions.Run.timeScale = Math.max(0.6, Math.min(1.6, speed / 2));
  }

  // Play an animation once over the top (e.g. a punch when firing a freeze blast)
  playOnce(name) {
    const a = this.actions[name];
    if (!a || this.frozen) return;
    this.oneShot = a;
    a.reset().fadeIn(0.08).play();
    if (this.current) this.current.fadeOut(0.08);
    this.current = a;
  }

  // Frozen: stop the animation dead and glow icy blue
  setFrozen(frozen) {
    this.frozen = frozen;
    if (this.mixer) this.mixer.timeScale = frozen ? 0 : 1;
    for (const m of this.materials) {
      if (!m.emissive) continue;
      m.emissive.copy(frozen ? ICE : new THREE.Color(0));
      m.emissiveIntensity = frozen ? 0.9 : 1;
    }
  }

  setTeamColor(color) {
    this.ring.material.color.set(color);
  }

  // Put the character at a 2D position (x, y), height z, facing angle
  place(x, y, z, angle) {
    this.root.position.set(x, z, y);      // 2D y = 3D z
    this.root.rotation.y = -angle;
    this.ring.position.y = 0.004 - z;     // the ring stays on the floor when we jump: shows where we'll land
  }

  update(dt) {
    if (this.mixer) this.mixer.update(dt);
  }

  dispose() {
    this.disposed = true;
    if (this.mixer) this.mixer.stopAllAction();
    for (const m of this.materials) m.dispose();
    this.ring.geometry.dispose();
    this.ring.material.dispose();
    this.root.removeFromParent();
  }
}
