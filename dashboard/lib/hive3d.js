// 3D hive: the most-bought report as hexagonal columns. Column height = what that agent really paid
// (net of rebates), so the falling price is visible as a skyline; the researcher stands in the centre.
// Loaded on demand; app.js keeps the flat SVG hive if WebGL or this import is unavailable.
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js";

export function createHive3D(host, { reduceMotion }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.domElement.setAttribute("aria-hidden", "true");
  const labels = document.createElement("div");
  labels.className = "hive-labels";
  host.append(renderer.domElement, labels);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1.6, 0.1, 100);
  scene.add(new THREE.HemisphereLight(0xfff1d6, 0x1a1206, 1.3));
  const sun = new THREE.DirectionalLight(0xffe2a8, 2.4);
  sun.position.set(-3, 7, 4);
  scene.add(sun);
  const group = new THREE.Group();
  scene.add(group);

  const column = new THREE.CylinderGeometry(1, 1, 1, 6);
  column.translate(0, 0.5, 0); // base on the floor, so scale.y is the height
  const mats = {
    res: new THREE.MeshStandardMaterial({ color: 0xf5b544, roughness: 0.35, metalness: 0.3, emissive: 0x3a2400 }),
    first: new THREE.MeshStandardMaterial({ color: 0xffd57e, roughness: 0.4, metalness: 0.2 }),
    bought: new THREE.MeshStandardMaterial({ color: 0xc98a22, roughness: 0.5, metalness: 0.15 }),
    next: new THREE.MeshStandardMaterial({ color: 0xf5b544, transparent: true, opacity: 0.22, roughness: 0.8 }),
    later: new THREE.MeshStandardMaterial({ color: 0x6b5634, transparent: true, opacity: 0.3, roughness: 0.9 }),
  };
  const dropGeo = new THREE.SphereGeometry(0.07, 12, 12);
  const dropMat = new THREE.MeshStandardMaterial({ color: 0xffd57e, emissive: 0x8a5a00 });

  let items = [];
  let drops = [];
  let fit = { x: 0, z: 0, d: 7 }; // camera target + distance, fitted to the columns that exist

  /** model: { cells: [{ x, z, h, kind, name, value }], drops: [[fromIndex, toIndex]] } */
  function update(model) {
    group.clear();
    labels.textContent = "";
    items = model.cells.map((c) => {
      const mesh = new THREE.Mesh(column, mats[c.kind]);
      mesh.scale.set(0.5, c.h, 0.5);
      mesh.position.set(c.x, 0, c.z);
      group.add(mesh);
      const el = document.createElement("div");
      el.className = `hl hl-${c.kind}`;
      const name = document.createElement("b");
      name.textContent = c.name; // values are text, never markup
      const value = document.createElement("span");
      value.textContent = c.value;
      el.append(name, value);
      labels.append(el);
      return { el, top: new THREE.Vector3(c.x, c.h, c.z) };
    });
    const xs = model.cells.map((c) => c.x), zs = model.cells.map((c) => c.z);
    const midX = (Math.min(...xs) + Math.max(...xs)) / 2, midZ = (Math.min(...zs) + Math.max(...zs)) / 2;
    const extent = Math.max(...model.cells.map((c) => Math.hypot(c.x - midX, c.z - midZ))) + 0.6;
    fit = { x: midX, z: midZ, d: 2.4 + extent * 2.9 };
    drops = model.drops.map(([i, j], n) => {
      const s = new THREE.Mesh(dropGeo, dropMat);
      group.add(s);
      return { s, a: items[i].top, b: items[j].top, phase: n * 0.27 };
    });
    resize();
  }

  function resize() {
    const w = host.clientWidth || 400;
    const h = Math.round(w * 0.62);
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = `${h}px`;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);

  const p = new THREE.Vector3();
  function frame(t) {
    requestAnimationFrame(frame);
    if (!host.offsetParent) return; // tab hidden: spend no GPU time
    const sway = reduceMotion ? 0 : Math.sin(t / 5000) * 0.22;
    // a steep look-down so the labels on neighbouring columns don't stack on each other
    camera.position.set(fit.x + Math.sin(sway) * fit.d * 0.55, fit.d * 1.05, fit.z + Math.cos(sway) * fit.d * 0.55);
    camera.lookAt(fit.x, 0.5, fit.z);
    for (const d of drops) {
      d.s.visible = !reduceMotion;
      if (reduceMotion) continue;
      const k = (t / 1900 + d.phase) % 1;
      d.s.position.lerpVectors(d.a, d.b, k);
      d.s.position.y += Math.sin(k * Math.PI) * 0.8; // arc over the columns
    }
    renderer.render(scene, camera);
    const W = renderer.domElement.clientWidth;
    const H = renderer.domElement.clientHeight;
    // Place each label over its column, then nudge any label that would cover an earlier one upwards.
    const placed = [];
    for (const it of items) {
      p.copy(it.top).project(camera);
      const w = it.el.offsetWidth, h = it.el.offsetHeight;
      const x = ((p.x + 1) / 2) * W - w / 2;
      let y = ((1 - p.y) / 2) * H - h * 1.15;
      for (const q of placed) if (x < q.x + q.w && q.x < x + w && y < q.y + q.h && q.y < y + h) y = q.y - h - 2;
      placed.push({ x, y, w, h });
      it.el.style.transform = `translate(${x}px, ${y}px)`;
    }
  }
  requestAnimationFrame(frame);
  return { update };
}
