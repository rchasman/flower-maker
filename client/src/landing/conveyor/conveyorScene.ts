import {
  BufferAttribute,
  BufferGeometry,
  InstancedMesh,
  Mesh,
  NoToneMapping,
  PerspectiveCamera,
  Points,
  Scene,
  SRGBColorSpace,
  Vector2,
  WebGLRenderer,
  type Material,
} from "three";
import {
  ARCHETYPES,
  conveyorState,
  HERO_TIME,
  LOOP_SECONDS,
  type BouquetState,
  type PlantState,
} from "./conveyorTimeline.ts";
import {
  buildFlowerGeometry,
  buildKraftWrapGeometry,
  buildRibbonGeometry,
  type PlantMeshData,
} from "./flowerGeometry.ts";
import {
  bayerAnchor,
  cameraTransform,
  computeCellGrid,
  computeFadeBounds,
  projectWorldPoint,
  type CameraTransform,
} from "./framing.ts";
import {
  botanicalGeometry,
  botanicalMaterial,
  pollenMaterial,
} from "./gbufferMaterial.ts";
import { createPost } from "./ditherPost.ts";
import { buildMachine } from "./machineGeometry.ts";

function createArtwork(scene: Scene) {
  const machine = buildMachine();
  scene.add(machine.root);
  function prepare(data: PlantMeshData) {
    return { geometry: botanicalGeometry(data), height: data.height };
  }
  const flowers = ARCHETYPES.map(kind => prepare(buildFlowerGeometry(kind)));
  const kraft = prepare(buildKraftWrapGeometry()),
    ribbon = prepare(buildRibbonGeometry());
  function createMesh(
    { geometry, height }: ReturnType<typeof prepare>,
    slot: number,
    isWrap = false,
  ) {
    const { material, uniforms } = botanicalMaterial(slot, height, isWrap);
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return (
      state: PlantState | BouquetState,
      view: CameraTransform,
      cols: number,
      rows: number,
      time: number,
      close = 1,
    ) => {
      mesh.visible = state.visible && close > 0;
      if (!mesh.visible) return;
      mesh.position.set(...state.position);
      mesh.rotation.set(...state.rotation, "YXZ");
      const { uvX, uvY } = projectWorldPoint(state.position, view, cols / rows);
      uniforms.uBayerAnchor.value = bayerAnchor(
        Math.floor(uvX * cols),
        Math.floor(uvY * rows),
      );
      uniforms.uOpacity.value = state.opacity;
      if ("bloom" in state) {
        uniforms.uBloom.value = state.bloom;
        uniforms.uColour.value = state.colour;
        const phase = (time * 2 * Math.PI) / LOOP_SECONDS + (slot % 4);
        uniforms.uSwayX.value = 0.014 * Math.sin(phase * 3);
        uniforms.uSwayZ.value = 0.009 * Math.cos(phase * 4);
      } else uniforms.uWrapClose.value = close;
    };
  }
  const plants = Array.from({ length: 12 }, (_, i) =>
    createMesh(flowers[i % 4]!, i),
  );
  const bouquets = Array.from({ length: 3 }, (_, i) => ({
    wrap: createMesh(kraft, 4 * i, true),
    bow: createMesh(ribbon, 4 * i + 1, true),
  }));
  const positions = new BufferAttribute(new Float32Array(48 * 3), 3),
    opacity = new BufferAttribute(new Float32Array(48), 1);
  const pollen = new Points(
    new BufferGeometry()
      .setAttribute("position", positions)
      .setAttribute("aOpacity", opacity),
    pollenMaterial(),
  );
  pollen.frustumCulled = false;
  scene.add(pollen);
  return (time: number, view: CameraTransform, cols: number, rows: number) => {
    const state = conveyorState(time);
    machine.update(state);
    for (const plant of state.plants)
      plants[plant.slot]!(plant, view, cols, rows, time);
    for (const [i, b] of state.bouquets.entries()) {
      bouquets[i]!.wrap(b, view, cols, rows, time, b.wrap);
      bouquets[i]!.bow(b, view, cols, rows, time, b.ribbon);
    }
    for (const [i, mote] of state.motes.entries()) {
      positions.setXYZ(i, ...mote.position);
      opacity.setX(i, mote.opacity);
    }
    positions.needsUpdate = true;
    opacity.needsUpdate = true;
  };
}
function disposeScene(scene: Scene) {
  const resources = new Set<Material | BufferGeometry | InstancedMesh>();
  scene.traverse(object => {
    if (object instanceof InstancedMesh) resources.add(object);
    if (object instanceof Mesh || object instanceof Points) {
      resources.add(object.geometry);
      if (Array.isArray(object.material))
        for (const material of object.material) resources.add(material);
      else resources.add(object.material);
    }
  });
  for (const resource of resources) resource.dispose();
  scene.clear();
}
export function mountConveyor(
  host: HTMLElement,
  { onFallback }: { onFallback: () => void },
): () => void {
  const params = new URLSearchParams(location.search);
  const requested = Number(params.get("conveyorT"));
  const frozen = params.has("conveyorT") && Number.isFinite(requested);
  const sweep = params.get("conveyorSweep") === "1";
  const canvas = document.createElement("canvas");
  canvas.className = "conveyor__canvas";
  canvas.setAttribute("aria-hidden", "true");
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const scene = new Scene();
  const initial = cameraTransform();
  const camera = new PerspectiveCamera(
    initial.fovDeg,
    1,
    initial.near,
    initial.far,
  );
  const pointer = new Vector2(),
    previous = new Vector2(),
    parallax = new Vector2(),
    target = new Vector2();
  const sweepStart = new Vector2(0.15, 0.19),
    sweepEnd = new Vector2(0.86, 0.61);
  let inside = false,
    stopped = false,
    frame = 0,
    last = 0,
    time = 0,
    cols = 1,
    rows = 1;
  let renderer: WebGLRenderer | undefined,
    post: ReturnType<typeof createPost> | undefined;
  let update: ReturnType<typeof createArtwork>;
  const observer = new ResizeObserver(resize);
  function stop() {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    observer.disconnect();
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerout", leave);
    window.removeEventListener("resize", resize);
    document.removeEventListener("visibilitychange", restart);
    motion.removeEventListener("change", restart);
    canvas.removeEventListener("webglcontextlost", fail);
    disposeScene(scene);
    post?.dispose();
    if (renderer) {
      if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
      renderer.dispose();
    }
    canvas.remove();
  }
  function fail() {
    if (stopped) return;
    stop();
    onFallback();
  }
  function move(event: PointerEvent) {
    if (motion.matches || frozen) return;
    target.set(
      (event.clientX / window.innerWidth) * 2 - 1,
      1 - (event.clientY / window.innerHeight) * 2,
    );
    const rect = canvas.getBoundingClientRect();
    pointer.set(
      (event.clientX - rect.left) / rect.width,
      (rect.bottom - event.clientY) / rect.height,
    );
    if (!inside) previous.copy(pointer);
    inside =
      pointer.x >= 0 && pointer.x <= 1 && pointer.y >= 0 && pointer.y <= 1;
  }
  function leave(event: PointerEvent) {
    if (!event.relatedTarget) {
      inside = false;
      target.set(0, 0);
    }
  }
  function draw(dt: number) {
    if (stopped || !post || document.visibilityState !== "visible") return;
    const reduced = motion.matches;
    const demo = sweep && !reduced;
    parallax.lerp(target, 1 - Math.exp(-3.5 * dt));
    const view = cameraTransform(parallax.x, parallax.y);
    camera.position.set(...view.position);
    camera.lookAt(...view.target);
    let t = time;
    if (frozen) t = requested;
    if (reduced) t = HERO_TIME;
    try {
      update(t, view, cols, rows);
      post.render(
        scene,
        camera,
        dt,
        demo ? sweepStart : previous,
        demo ? sweepEnd : pointer,
        demo || (!reduced && inside),
        reduced || frozen,
      );
      previous.copy(pointer);
    } catch (error) {
      console.warn("Conveyor rendering failed", error);
      fail();
    }
  }
  function animate(now: number) {
    if (
      stopped ||
      document.visibilityState !== "visible" ||
      motion.matches ||
      frozen
    )
      return;
    const dt = last ? Math.min(0.05, Math.max(0, (now - last) / 1000)) : 0;
    time = (time + dt) % (3 * LOOP_SECONDS);
    last = now;
    draw(dt);
    if (!stopped) frame = requestAnimationFrame(animate);
  }
  function restart() {
    cancelAnimationFrame(frame);
    last = 0;
    inside = false;
    target.set(0, 0);
    parallax.set(0, 0);
    if (stopped || document.visibilityState !== "visible") return;
    draw(0);
    if (!stopped && !frozen && !motion.matches)
      frame = requestAnimationFrame(animate);
  }
  function resize() {
    if (stopped || !renderer || !post) return;
    const rect = host.getBoundingClientRect();
    const grid = computeCellGrid(
      rect.width,
      rect.height,
      window.devicePixelRatio,
    );
    cols = grid.cols;
    rows = grid.rows;
    canvas.style.width = `${grid.snapWidth}px`;
    canvas.style.height = `${grid.snapHeight}px`;
    renderer.setSize(cols, rows, false);
    camera.aspect = cols / rows;
    camera.updateProjectionMatrix();
    const font = Number.parseFloat(
      getComputedStyle(document.documentElement).fontSize,
    );
    post.resize(
      cols,
      rows,
      computeFadeBounds(grid.snapWidth, grid.snapHeight, font, camera.aspect),
    );
    draw(0);
  }
  try {
    renderer = new WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: frozen,
    });
    // r188 requires a registered display space here. The raw composite omits all transfer functions.
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = NoToneMapping;
    renderer.setClearColor(0, 0);
    renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
      throw new Error(
        [
          gl.getProgramInfoLog(program),
          gl.getShaderInfoLog(vertex),
          gl.getShaderInfoLog(fragment),
        ].join("\n"),
      );
    };
    post = createPost(renderer);
    update = createArtwork(scene);
    host.append(canvas);
    canvas.addEventListener("webglcontextlost", fail);
    motion.addEventListener("change", restart);
    document.addEventListener("visibilitychange", restart);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerout", leave);
    window.addEventListener("resize", resize);
    observer.observe(host);
    resize();
    if (
      !stopped &&
      !motion.matches &&
      !frozen &&
      document.visibilityState === "visible"
    )
      frame = requestAnimationFrame(animate);
  } catch (error) {
    console.warn("Conveyor initialization failed", error);
    fail();
  }
  return stop;
}
