// Стереорендер: дві камери, кожна малює свою половину екрана.
import {
  BufferAttribute, Color, GridHelper, Group, LinearFilter, Mesh, MeshBasicMaterial, PerspectiveCamera,
  PlaneGeometry, Quaternion, Scene, SRGBColorSpace, VideoTexture, WebGLRenderer,
} from 'three';
import { deviceQuaternion, eyeU, recenter, screenAspect, type Eye, type Layout } from './lib';

const IPD = 0.064;
const DISTANCE = 3;
const SCREEN_WIDTH = 3.6;
const LAYER = { left: 1, right: 2 } as const;

export class StereoView {
  readonly renderer: WebGLRenderer;
  gyroEvents = 0;
  frames = 0;
  longFrames = 0;

  private scene = new Scene();
  private head = new Group();
  private eyes: Record<Eye, PerspectiveCamera>;
  private screens: Mesh<PlaneGeometry, MeshBasicMaterial>[] = [];
  private texture: VideoTexture | null = null;
  private device: { a: number; b: number; g: number } | null = null;
  private yawFix = new Quaternion();
  private needCenter = true;
  private mouse = { yaw: 0, pitch: 0 };
  private lastFrame = 0;

  constructor(private canvas: HTMLCanvasElement, private video: HTMLVideoElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.autoClear = false;
    this.scene.background = new Color(0x07080a);
    const grid = new GridHelper(20, 20, 0x3a4350, 0x1c222a);
    grid.position.y = -1.6;
    this.scene.add(grid, this.head);

    const makeEye = (eye: Eye) => {
      const camera = new PerspectiveCamera(85, 1, 0.05, 100);
      camera.position.x = eye === 'left' ? -IPD / 2 : IPD / 2;
      camera.layers.enable(LAYER[eye]);
      this.head.add(camera);
      return camera;
    };
    this.eyes = { left: makeEye('left'), right: makeEye('right') };

    addEventListener('resize', () => this.resize());
    addEventListener('deviceorientation', (e) => {
      if (e.alpha === null || e.beta === null || e.gamma === null) return;
      this.gyroEvents++;
      this.device = { a: e.alpha, b: e.beta, g: e.gamma };
    });
    // Миша або палець: поворот погляду, коли гіроскопа немає (режим для комп'ютера).
    canvas.addEventListener('pointermove', (e) => {
      if (!e.buttons || this.device) return;
      this.mouse.yaw += e.movementX * 0.004;
      this.mouse.pitch = Math.max(-1.5, Math.min(1.5, this.mouse.pitch + e.movementY * 0.004));
    });
  }

  get hasGyro(): boolean {
    return this.device !== null;
  }

  center(): void {
    this.needCenter = true;
    this.mouse = { yaw: 0, pitch: 0 };
  }

  resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 3));
    this.renderer.setSize(w, h, false);
    for (const camera of Object.values(this.eyes)) {
      camera.aspect = w / 2 / h;
      camera.updateProjectionMatrix();
    }
  }

  /** Викликати після loadedmetadata: розмір текстури залежить від відео. */
  show(layout: Layout): void {
    this.clear();
    const { videoWidth, videoHeight } = this.video;
    this.texture = new VideoTexture(this.video);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.minFilter = LinearFilter;
    this.texture.magFilter = LinearFilter;
    const height = SCREEN_WIDTH / screenAspect(layout, videoWidth, videoHeight);
    for (const eye of ['left', 'right'] as const) {
      const geometry = new PlaneGeometry(SCREEN_WIDTH, height);
      const uv = geometry.getAttribute('uv') as BufferAttribute;
      const { offset, scale } = eyeU(layout, eye);
      for (let i = 0; i < uv.count; i++) uv.setX(i, offset + uv.getX(i) * scale);
      const mesh = new Mesh(geometry, new MeshBasicMaterial({ map: this.texture, toneMapped: false }));
      mesh.position.z = -DISTANCE;
      mesh.layers.set(LAYER[eye]);
      this.screens.push(mesh);
      this.scene.add(mesh);
    }
  }

  clear(): void {
    for (const mesh of this.screens) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.screens = [];
    this.texture?.dispose();
    this.texture = null;
  }

  start(): void {
    this.resize();
    this.lastFrame = 0;
    this.renderer.setAnimationLoop((now) => this.render(now));
  }

  stop(): void {
    this.renderer.setAnimationLoop(null);
  }

  private render(now: number): void {
    this.frames++;
    if (this.lastFrame && now - this.lastFrame > 25) this.longFrames++;
    this.lastFrame = now;

    if (this.device) {
      const angle = screen.orientation?.angle ?? (window as { orientation?: number }).orientation ?? 0;
      const q = deviceQuaternion(this.device.a, this.device.b, this.device.g, angle);
      if (this.needCenter) {
        this.yawFix = recenter(q);
        this.needCenter = false;
      }
      this.head.quaternion.copy(this.yawFix).multiply(q);
    } else {
      this.head.rotation.set(this.mouse.pitch, this.mouse.yaw, 0, 'YXZ');
    }

    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.renderer.setScissorTest(true);
    for (const eye of ['left', 'right'] as const) {
      const x = eye === 'left' ? 0 : w / 2;
      this.renderer.setViewport(x, 0, w / 2, h);
      this.renderer.setScissor(x, 0, w / 2, h);
      this.renderer.clear();
      this.renderer.render(this.scene, this.eyes[eye]);
    }
  }
}
