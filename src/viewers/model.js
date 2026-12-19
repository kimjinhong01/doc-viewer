// 3D 모형: STL, OBJ, PLY, GLB/GLTF, 3MF, FBX. 끌어서 돌리고 휠로 확대한다.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const fail = (msg) => Object.assign(new Error(msg), { userFacing: true });
const exact = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const material = () => new THREE.MeshStandardMaterial({ color: 0xb9c2d3, roughness: 0.65, metalness: 0.05, side: THREE.DoubleSide });

function meshOf(geometry, points = false) {
  if (!geometry.getAttribute('position')?.count) throw new Error('empty');
  if (!points && !geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const m = material();
  if (geometry.getAttribute('color')) {
    m.vertexColors = true;
    m.color.set(0xffffff);
  }
  return points ? new THREE.Points(geometry, new THREE.PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors: m.vertexColors, color: m.vertexColors ? 0xffffff : 0x5c6b8a })) : new THREE.Mesh(geometry, m);
}

// 바깥 파일(그림·버퍼)은 이 파일 하나로는 알 수 없다. 요청하지 않고 건너뛴다.
function localOnly() {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => (/^(data|blob):/.test(url) ? url : 'data:,'));
  return manager;
}

const LOADERS = {
  async stl(bytes) {
    const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
    return { object: meshOf(new STLLoader().parse(exact(bytes))), up: 'z' };
  },
  async ply(bytes) {
    const { PLYLoader } = await import('three/addons/loaders/PLYLoader.js');
    const geometry = new PLYLoader().parse(exact(bytes));
    return { object: meshOf(geometry, !geometry.index), up: 'z' }; // 면이 없으면 점 구름
  },
  async obj(bytes) {
    const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
    const object = new OBJLoader().parse(new TextDecoder().decode(bytes));
    object.traverse((o) => {
      if (o.isMesh) o.material = material();
    });
    return { object };
  },
  async gltf(bytes) {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
    const loader = new GLTFLoader(localOnly()).setMeshoptDecoder(MeshoptDecoder);
    const g = await loader.parseAsync(exact(bytes), '');
    return { object: g.scene, clips: g.animations };
  },
  async '3mf'(bytes) {
    const { ThreeMFLoader } = await import('three/addons/loaders/3MFLoader.js');
    return { object: new ThreeMFLoader().parse(exact(bytes)), up: 'z' };
  },
  async fbx(bytes) {
    const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
    const object = new FBXLoader(localOnly()).parse(exact(bytes), '');
    // 재질을 그대로 옮기지 못해 새까맣게 나오면 모양이 보이지 않으므로 짙은 회색으로 그린다
    object.traverse((o) => {
      for (const m of [o.material].flat()) if (m?.color && !m.map && !m.emissiveMap && Math.max(m.color.r, m.color.g, m.color.b) < 0.01) m.color.set(0x4a505c);
    });
    return { object, clips: object.animations };
  },
};
LOADERS.glb = LOADERS.gltf;

export default async function openModel({ container, bytes, ext, theme }) {
  let loaded;
  try {
    loaded = await (bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 ? LOADERS.glb : LOADERS[ext])(bytes);
  } catch (err) {
    console.warn(err);
    const text = String(err?.message);
    if (/draco|ktx2/i.test(text)) throw fail('아직 지원하지 않는 방식으로 압축된 3D 파일이에요.');
    if (ext === 'gltf') throw fail('이 GLTF 는 다른 파일(.bin, 그림)이 함께 있어야 열려요. GLB 로 저장하면 하나로 묶여요.');
    throw fail('3D 파일이 손상됐거나 읽을 수 없는 구성이에요.');
  }
  const { object, up, clips = [] } = loaded;
  const root = new THREE.Group();
  if (up === 'z') object.rotation.x = -Math.PI / 2; // 3D 프린터·캐드 파일은 위가 Z 축
  root.add(object);
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) throw fail('보여 줄 모양이 없는 3D 파일이에요.');

  const stage = document.createElement('div');
  stage.className = 'model-stage';
  const canvas = document.createElement('canvas');
  const info = document.createElement('p');
  info.className = 'model-info';
  stage.append(canvas, info);
  container.append(stage);
  container.classList.add('fill');

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  } catch {
    throw fail('이 기기에서 3D 화면을 쓸 수 없어요.');
  }
  const scene = new THREE.Scene();
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 1e-6);
  root.position.set(-center.x, -box.min.y, -center.z);
  scene.add(root);
  const step = 10 ** Math.floor(Math.log10(radius));
  const cells = Math.ceil((radius * 3) / step);
  const grid = new THREE.GridHelper(cells * step, cells, theme === 'dark' ? 0x4a5264 : 0xb4bccb, theme === 'dark' ? 0x2c3240 : 0xdde2ea);
  scene.add(grid, new THREE.HemisphereLight(0xffffff, 0x8890a0, 2.1));
  const camera = new THREE.PerspectiveCamera(40, 1, radius / 200, radius * 100);
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(1, 1.5, 1.2);
  camera.add(key);
  scene.add(camera);

  let triangles = 0;
  root.traverse((o) => {
    const g = o.isMesh && o.geometry;
    if (g) triangles += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
  });
  const n = (x) => Number(x.toPrecision(4)).toLocaleString('ko-KR');
  info.textContent = `가로 ${n(size.x)} × 높이 ${n(size.y)} × 깊이 ${n(size.z)} · 면 ${Math.round(triangles).toLocaleString()}개`;

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  const reset = () => {
    const dist = radius / Math.sin((20 * Math.PI) / 180) * Math.max(1, 1 / camera.aspect);
    controls.target.set(0, size.y / 2, 0);
    camera.position.set(dist * 0.55, size.y / 2 + dist * 0.4, dist * 0.75);
    controls.update();
  };
  const resize = () => {
    const w = stage.clientWidth || 800;
    const h = stage.clientHeight || 600;
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  reset();
  const watch = new ResizeObserver(resize);
  watch.observe(stage);
  canvas.addEventListener('dblclick', reset);

  let mixer = null;
  if (clips.length) {
    mixer = new THREE.AnimationMixer(object);
    mixer.clipAction(clips[0]).play();
  }
  const timer = new THREE.Timer();
  renderer.setAnimationLoop(() => {
    timer.update();
    mixer?.update(timer.getDelta());
    controls.update();
    renderer.render(scene, camera);
  });
  renderer.render(scene, camera);

  return {
    pageCount: 0,
    fit: 'none',
    zoomable: false,
    hint: '끌어서 돌리고, 휠이나 두 손가락으로 확대해요. 두 번 누르면 처음 위치로 돌아가요.',
    contentSize: () => null,
    setZoom() {},
    goToPage() {},
    async draw() {
      renderer.render(scene, camera);
      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext('2d').drawImage(canvas, 0, 0);
      return copy;
    },
    destroy() {
      renderer.setAnimationLoop(null);
      watch.disconnect();
      controls.dispose();
      root.traverse((o) => {
        o.geometry?.dispose();
        for (const m of [o.material].flat()) m?.dispose?.();
      });
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
