"use strict";

/**
 * particles.js — Two-layer Three.js particle background
 *
 * Layer A: 500 tiny white particles, opacity 0.15–0.35, slow drift
 * Layer B: 100 teal accent particles, opacity 0.4–0.7, faster drift
 *
 * Circular sprites via radial-gradient canvas texture (not squares).
 * Mouse parallax: ±0.5 camera units, 0.05 easing factor.
 * Pauses on hidden tab. Respects prefers-reduced-motion.
 */

(function () {
  const canvas = document.getElementById("particle-canvas");
  if (!canvas || typeof THREE === "undefined") return;

  const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const COUNT_WHITE = REDUCED ? 150 : 500;
  const COUNT_TEAL  = REDUCED ? 30  : 100;

  // ── Renderer ─────────────────────────────────────────────────────────────
  const scene    = new THREE.Scene();
  const camera   = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 100);
  camera.position.z = 5;

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.setClearColor(0x000000, 0);

  // ── Circular sprite texture ───────────────────────────────────────────────
  function makeCircleTexture() {
    const size = 64;
    const c   = document.createElement("canvas");
    c.width = c.height = size;
    const ctx  = c.getContext("2d");
    const half = size / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0,   "rgba(255,255,255,1)");
    grad.addColorStop(0.5, "rgba(255,255,255,0.6)");
    grad.addColorStop(1,   "rgba(255,255,255,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    return new THREE.CanvasTexture(c);
  }

  const sprite = makeCircleTexture();

  // ── Build a particle layer ────────────────────────────────────────────────
  function makeLayer({ count, color, pointSize, speed, opacity, spread }) {
    const positions  = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      positions[i*3]   = (Math.random() - 0.5) * spread;
      positions[i*3+1] = (Math.random() - 0.5) * spread * 0.70;
      positions[i*3+2] = (Math.random() - 0.5) * spread * 0.35;

      velocities[i*3]   = (Math.random() - 0.5) * speed;
      velocities[i*3+1] = (Math.random() - 0.5) * speed;
      velocities[i*3+2] = (Math.random() - 0.5) * speed * 0.25;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

    const mat = new THREE.PointsMaterial({
      color,
      size: pointSize,
      map: sprite,
      transparent: true,
      opacity,
      depthWrite: false,
      sizeAttenuation: true,
      blending: THREE.AdditiveBlending,
    });

    const points = new THREE.Points(geo, mat);
    scene.add(points);

    return { geo, positions, velocities, count };
  }

  const layerWhite = makeLayer({
    count:     COUNT_WHITE,
    color:     0xffffff,
    pointSize: 0.032,
    speed:     0.0007,
    opacity:   0.22,
    spread:    14,
  });

  const layerTeal = makeLayer({
    count:     COUNT_TEAL,
    color:     0x00d4aa,
    pointSize: 0.055,
    speed:     0.0013,
    opacity:   0.55,
    spread:    12,
  });

  // ── Mouse parallax ────────────────────────────────────────────────────────
  const mouse = { tx: 0, ty: 0, cx: 0, cy: 0 };
  if (!REDUCED) {
    window.addEventListener("mousemove", (e) => {
      mouse.tx = (e.clientX / innerWidth  - 0.5) *  0.50;
      mouse.ty = (e.clientY / innerHeight - 0.5) * -0.35;
    });
  }

  // ── Resize ────────────────────────────────────────────────────────────────
  window.addEventListener("resize", () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  // ── Animation loop ────────────────────────────────────────────────────────
  let raf;

  function driftLayer(layer) {
    const { positions, velocities, count } = layer;
    for (let i = 0; i < count; i++) {
      positions[i*3]   += velocities[i*3];
      positions[i*3+1] += velocities[i*3+1];
      positions[i*3+2] += velocities[i*3+2];
      if (Math.abs(positions[i*3])   > 7.5) velocities[i*3]   *= -1;
      if (Math.abs(positions[i*3+1]) > 6.0) velocities[i*3+1] *= -1;
      if (Math.abs(positions[i*3+2]) > 3.0) velocities[i*3+2] *= -1;
    }
    layer.geo.attributes.position.needsUpdate = true;
  }

  function animate() {
    raf = requestAnimationFrame(animate);
    if (document.hidden) return;

    driftLayer(layerWhite);
    driftLayer(layerTeal);

    if (!REDUCED) {
      mouse.cx += (mouse.tx - mouse.cx) * 0.05;
      mouse.cy += (mouse.ty - mouse.cy) * 0.05;
      camera.position.x = mouse.cx;
      camera.position.y = mouse.cy;
    }

    renderer.render(scene, camera);
  }

  animate();

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) cancelAnimationFrame(raf);
    else animate();
  });
})();
