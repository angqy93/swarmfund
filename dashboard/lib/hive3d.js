// 3D hive: the most-bought report as glossy honey columns. Column height = what that agent really paid
// (net of rebates), so the falling price reads as a skyline; the researcher stands, glowing, in the centre.
// Loaded on demand ("three" comes from the import map in index.html); app.js keeps the flat SVG hive
// if WebGL or this import is unavailable.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

const BG = 0x0d0a05; // page background, so the floor and fog melt into the page
const RISE_MS = 1100;

// One hexagon outline (pointy side toward the viewer, matching the flat hive), extruded upwards with a bevel.
function columnGeometry(height) {
  const shape = new THREE.Shape();
  for (let k = 0; k < 6; k++) {
    const a = (Math.PI / 3) * k + Math.PI / 6;
    const x = Math.cos(a) * 0.44, y = Math.sin(a) * 0.44;
    if (k === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  const depth = Math.max(0.02, height - 0.08);
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 3, curveSegments: 1 });
  g.rotateX(-Math.PI / 2); // extrude along +y
  g.translate(0, 0.04, 0);
  return g;
}

export function createHive3D(host, { reduceMotion }) {
  const small = host.clientWidth < 520;
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2));
  renderer.setClearColor(BG, 1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.domElement.setAttribute("aria-hidden", "true");
  const labels = document.createElement("div");
  labels.className = "hive-labels";
  host.append(renderer.domElement, labels);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(BG, 8, 16);
  const camera = new THREE.PerspectiveCamera(32, 1.4, 0.1, 100);

  scene.add(new THREE.HemisphereLight(0xffe9c4, 0x140d05, 0.55));
  const key = new THREE.DirectionalLight(0xfff0d0, 2.6);
  key.position.set(-4, 8, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -5; key.shadow.camera.right = 5; key.shadow.camera.top = 5; key.shadow.camera.bottom = -5;
  key.shadow.radius = 4;
  key.shadow.bias = -0.0005;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xff9a2e, 2.2); // warm back light that outlines the column edges
  rim.position.set(3, 4, -6);
  scene.add(rim);
  const glow = new THREE.PointLight(0xffb347, 2.2, 5, 2); // honey glow from the researcher
  scene.add(glow);

  const floor = new THREE.Mesh(new THREE.CircleGeometry(12, 64), new THREE.MeshStandardMaterial({ color: 0x1a130a, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const honey = (color, extra = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.28, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.12, ...extra });
  const mats = {
    res: honey(0xf5b544, { emissive: 0xff8a00, emissiveIntensity: 0.18 }),
    first: honey(0xffcf6b),
    bought: honey(0xd9952a),
    next: new THREE.MeshPhysicalMaterial({ color: 0xf5b544, transparent: true, opacity: 0.18, roughness: 0.2, clearcoat: 1 }),
    later: new THREE.MeshPhysicalMaterial({ color: 0x8a6a35, transparent: true, opacity: 0.16, roughness: 0.6 }),
  };
  const dropGeo = new THREE.SphereGeometry(0.075, 16, 16);
  const dropMat = new THREE.MeshStandardMaterial({ color: 0xffd57e, emissive: 0xffb020, emissiveIntensity: 2.2 });

  // Glow only on the brightest parts (researcher, drops, highlights), so the page stays calm.
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.32, 0.5, 0.9);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const group = new THREE.Group();
  scene.add(group);
  let items = [];
  let drops = [];
  let fit = { x: 0, z: 0, d: 7 };
  let riseStart = -1;
  const prevHeights = new Map(); // key → last height, so only new or changed columns rise

  /** model: { cells: [{ key, x, z, h, kind, name, value }], drops: [[fromIndex, toIndex]] } */
  function update(model) {
    for (const it of items) it.mesh.geometry.dispose();
    group.clear();
    labels.textContent = "";
    items = model.cells.map((c) => {
      const mesh = new THREE.Mesh(columnGeometry(c.h), mats[c.kind]);
      mesh.position.set(c.x, 0, c.z);
      mesh.castShadow = c.kind !== "next" && c.kind !== "later";
      mesh.receiveShadow = true;
      group.add(mesh);
      const el = document.createElement("div");
      el.className = `hl hl-${c.kind}`;
      const name = document.createElement("b");
      name.textContent = c.name; // values are text, never markup
      const value = document.createElement("span");
      value.textContent = c.value;
      el.append(name, value);
      labels.append(el);
      const from = reduceMotion ? c.h : Math.min(c.h, prevHeights.get(c.key) ?? 0.02);
      prevHeights.set(c.key, c.h);
      return { mesh, el, h: c.h, from, top: new THREE.Vector3(c.x, c.h, c.z) };
    });
    const res = model.cells.find((c) => c.kind === "res");
    if (res) glow.position.set(res.x, res.h + 0.6, res.z);
    drops = model.drops.map(([i, j], n) => {
      const s = new THREE.Mesh(dropGeo, dropMat);
      group.add(s);
      return { s, a: items[i].top, b: items[j].top, phase: n * 0.27 };
    });
    const xs = model.cells.map((c) => c.x), zs = model.cells.map((c) => c.z);
    const midX = (Math.min(...xs) + Math.max(...xs)) / 2, midZ = (Math.min(...zs) + Math.max(...zs)) / 2;
    const extent = Math.max(...model.cells.map((c) => Math.hypot(c.x - midX, c.z - midZ))) + 0.6;
    fit = { x: midX, z: midZ, d: 3.2 + extent * 2.6 };
    riseStart = -1; // start the rise on the next frame
    resize();
  }

  function resize() {
    const w = host.clientWidth || 400;
    const h = Math.round(w * 0.72);
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    bloom.resolution.set(w / 2, h / 2);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = `${h}px`;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);

  const p = new THREE.Vector3();
  const ease = (k) => 1 - (1 - k) ** 3;
  function frame(t) {
    requestAnimationFrame(frame);
    if (!host.offsetParent) return; // tab hidden: spend no GPU time
    if (riseStart < 0) riseStart = t;
    const rise = reduceMotion ? 1 : ease(Math.min(1, (t - riseStart) / RISE_MS));
    for (const it of items) {
      const h = it.from + (it.h - it.from) * rise;
      it.mesh.scale.y = h / it.h;
      it.top.y = h;
    }
    const sway = reduceMotion ? 0 : Math.sin(t / 6000) * 0.25;
    camera.position.set(fit.x + Math.sin(sway) * fit.d * 0.62, fit.d * 0.78, fit.z + Math.cos(sway) * fit.d * 0.62);
    camera.lookAt(fit.x, 0.75, fit.z);
    for (const d of drops) {
      d.s.visible = !reduceMotion && rise === 1;
      if (!d.s.visible) continue;
      const k = (t / 1900 + d.phase) % 1;
      d.s.position.lerpVectors(d.a, d.b, k);
      d.s.position.y += Math.sin(k * Math.PI) * 0.25 - 0.15; // low arc, below the labels
    }
    composer.render();
    // Place each label over its column; a label that would cover an earlier one moves sideways, never out of frame.
    const W = renderer.domElement.clientWidth, H = renderer.domElement.clientHeight;
    const placed = [];
    for (const it of items) {
      p.copy(it.top).project(camera);
      const w = it.el.offsetWidth, h = it.el.offsetHeight;
      let x = ((p.x + 1) / 2) * W - w / 2;
      let y = ((1 - p.y) / 2) * H - h * 1.15;
      const hit = () => placed.find((q) => x < q.x + q.w && q.x < x + w && y < q.y + q.h && q.y < y + h);
      for (let tries = 0, q; (q = hit()) && tries < 6; tries++) x = x + w / 2 < q.x + q.w / 2 ? q.x - w - 4 : q.x + q.w + 4;
      x = Math.min(Math.max(x, 4), W - w - 4); // never leave the frame
      y = Math.min(Math.max(y, 4), H - h - 4);
      placed.push({ x, y, w, h });
      it.el.style.transform = `translate(${x}px, ${y}px)`;
    }
  }
  requestAnimationFrame(frame);
  return { update };
}
