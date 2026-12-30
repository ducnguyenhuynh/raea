// A model to turn around and look at, playing one of its clips.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

let it, on, playing, wanted, bared;
function make(place) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }),
    scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1000),
    turn = new OrbitControls(camera, renderer.domElement),
    clock = new THREE.Timer();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment()).texture;
  const sun = new THREE.DirectionalLight("#fff", 1.5);
  sun.position.set(2, 4, 3);
  scene.add(sun);
  place.prepend(renderer.domElement);
  const size = () => {
    const { clientWidth: w, clientHeight: h } = place;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(size).observe(place);
  size();
  renderer.setAnimationLoop((t) => {
    clock.update(t);
    it.mixer?.update(clock.getDelta());
    if (it.bones?.visible) dots();
    turn.update();
    renderer.render(scene, camera);
  });
  return { renderer, scene, camera, turn };
}
/** Its bones over it: a line from each to the next, and a dot where it turns. */
function bare(model) {
  const lines = new THREE.SkeletonHelper(model),
    dot = new THREE.BufferGeometry(),
    all = new THREE.Group();
  if (!lines.bones.length) return;
  dot.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(lines.bones.length * 3), 3),
  );
  const round = document.createElement("canvas"),
    ink = round.getContext("2d");
  round.width = round.height = 32;
  ink.arc(16, 16, 13, 0, 7);
  ink.fillStyle = "#fff";
  ink.fill();
  ink.lineWidth = 5;
  ink.strokeStyle = "#1677ff";
  ink.stroke();
  const at = new THREE.Points(
    dot,
    new THREE.PointsMaterial({
      size: 11,
      sizeAttenuation: false,
      map: new THREE.CanvasTexture(round),
      transparent: true,
      depthTest: false,
    }),
  );
  at.frustumCulled = lines.frustumCulled = false;
  lines.setColors?.(new THREE.Color("#1677ff"), new THREE.Color("#1677ff"));
  lines.renderOrder = 1;
  at.renderOrder = 2;
  all.add(lines, at);
  all.userData = { bones: lines.bones, at };
  return all;
}
const spot = new THREE.Vector3();
function dots() {
  const { bones, at } = it.bones.userData,
    p = at.geometry.getAttribute("position");
  for (const [i, b] of bones.entries()) p.setXYZ(i, ...spot.setFromMatrixPosition(b.matrixWorld));
  p.needsUpdate = true;
}
/** With its bones shown, what's in front of them is seen through. */
function clear(model, through) {
  model.traverse((o) => {
    for (const m of [o.material].flat().filter(Boolean)) {
      m.transparent = through;
      m.opacity = through ? 0.45 : 1;
      m.needsUpdate = true;
    }
  });
}
function drop(model) {
  model.removeFromParent();
  model.traverse((o) => {
    o.geometry?.dispose();
    for (const m of [o.material].flat().filter(Boolean)) {
      for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
      m.dispose();
    }
  });
}
/** Shows the model at `url` in `place`, or nothing with none. */
export async function show(place, url, clip, say, bones = false) {
  wanted = clip;
  bared = bones;
  if (!url) {
    if (it) it.renderer.domElement.hidden = true;
    return;
  }
  try {
    it ??= make(place);
  } catch {
    return say("Trình duyệt này không hiện được 3D. Vẫn tải model về được.");
  }
  it.renderer.domElement.hidden = false;
  if (on !== url) {
    on = url;
    let is;
    try {
      is = await new GLTFLoader().loadAsync(url);
    } catch (e) {
      if (on === url) say(`Không mở được model: ${e.message}`);
      return;
    }
    // another was asked for meanwhile
    if (on !== url) return drop(is.scene);
    if (it.model) drop(it.model);
    if (it.bones) drop(it.bones);
    it.model = is.scene;
    it.clips = is.animations;
    it.mixer = new THREE.AnimationMixer(is.scene);
    playing = undefined;
    it.scene.add(is.scene);
    it.bones = bare(is.scene);
    if (it.bones) {
      it.bones.visible = false;
      it.scene.add(it.bones);
    }
    is.scene.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(is.scene, true),
      middle = b.getCenter(new THREE.Vector3()),
      far = b.getSize(new THREE.Vector3()).length() || 1;
    it.camera.near = far / 100;
    it.camera.far = far * 20;
    it.camera.position.copy(middle).add(new THREE.Vector3(0.35, 0.2, 1).setLength(far * 1.6));
    it.camera.updateProjectionMatrix();
    it.turn.target.copy(middle);
  }
  // what's wanted may have changed while it loaded
  if (it.bones && it.bones.visible !== bared) {
    it.bones.visible = bared;
    clear(it.model, bared);
  }
  if (!it.mixer || playing === wanted) return;
  playing = wanted;
  it.mixer.stopAllAction();
  const found = it.clips.find((a) => a.name === wanted);
  if (found) it.mixer.clipAction(found).play();
}
