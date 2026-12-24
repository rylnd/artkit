// three.js (run `artkit add three` first): an ES-module sketch with npm imports
/* @artkit {
  mode: 'animated',
  canvas: 'webgl',
  size: '1080x1080',
  fps: 30,
  duration: 6,
} */
import * as THREE from 'three';

const { width, height } = artkit;
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(width, height);
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#0e0d12');
const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
camera.position.set(0, 0, 11);

const knot = new THREE.Mesh(
  new THREE.TorusKnotGeometry(2, 0.55, 220, 32, 2, 3),
  new THREE.MeshStandardMaterial({ color: '#ff8a5c', roughness: 0.35, metalness: 0.2 }),
);
scene.add(knot);
scene.add(new THREE.HemisphereLight('#9ad0ff', '#2a1a10', 1.2));
const key = new THREE.DirectionalLight('#ffffff', 2.4);
key.position.set(4, 6, 5);
scene.add(key);

// setAnimationLoop runs on requestAnimationFrame, so `ms` follows artkit's clock.
renderer.setAnimationLoop((ms) => {
  const t = ms / 1000;
  knot.rotation.set(t * 0.4, t * 0.6, 0);
  knot.material.color.setHSL((0.05 + t * 0.04) % 1, 0.8, 0.6);
  renderer.render(scene, camera);
});
