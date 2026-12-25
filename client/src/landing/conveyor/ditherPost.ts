import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  DataTexture,
  DepthTexture,
  GLSL3,
  LinearFilter,
  Mesh,
  NearestFilter,
  NoBlending,
  NoColorSpace,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  UnsignedIntType,
  Vector2,
  WebGLRenderTarget,
  type WebGLRenderer,
} from "three";
import { INKS } from "../../botanical/inks.ts";
import { STAGE_TOP } from "./framing.ts";

const vertexShader = `
out vec2 vUv;
void main(){
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy,0.0,1.0);
}`;
const trailShader = `
in vec2 vUv;
uniform sampler2D uHistory;
uniform float uDecay, uAspect;
uniform bool uInside;
uniform vec2 uPrev, uPointer;
out vec4 trail;
void main(){
  float value = max(0.0, texture(uHistory,vUv).r * uDecay - 1.5 / 255.0);
  if (uInside) {
    vec2 scale = vec2(uAspect,1.0);
    vec2 a = (vUv-uPrev)*scale, segment = (uPointer-uPrev)*scale;
    float t = clamp(dot(a,segment)/max(dot(segment,segment),0.000001),0.0,1.0);
    value = max(value,1.0-smoothstep(0.045,0.22,length(a-t*segment)));
  }
  trail = vec4(value,0.0,0.0,1.0);
}`;
const compositeShader = `
in vec2 vUv;
uniform sampler2D uColor, uNormal, uPalette, uTrail;
uniform highp sampler2D uDepth;
uniform float uStageTop, uCopyHalf, uSideHalf;
out vec4 result;
const vec3 GROUND = vec3(9.0)/255.0;
const vec3 PAPER = vec3(245.0,244.0,239.0)/255.0;
const ivec2 adjacent[4] = ivec2[4](ivec2(1,0),ivec2(-1,0),ivec2(0,1),ivec2(0,-1));
float bayer8(ivec2 p){
  int n = 0;
  for (int i=0;i<3;i++) {
    int x = (p.x >> i)&1, y = (p.y >> i)&1;
    n = (n<<2) | ((x^y)<<1) | y;
  }
  return (float(n)+0.5)/64.0;
}
struct Cell {float tone; int row; float colour; int part; vec3 normal; ivec2 anchor; float depth;};
Cell readCell(ivec2 p){
  ivec2 origin = 2*clamp(p,ivec2(0),textureSize(uColor,0)/2-1);
  float tone = 0.0, depth = 1.0;
  ivec2 nearest = origin;
  vec4 tag = vec4(0.0);
  for(int i=0;i<4;i++){
    ivec2 q = origin+ivec2(i&1,i>>1);
    vec4 sampleColor = texelFetch(uColor,q,0);
    float z = texelFetch(uDepth,q,0).r;
    tone += sampleColor.r;
    if (z < depth){depth = z; nearest = q; tag = sampleColor;}
  }
  vec4 n = texelFetch(uNormal,nearest,0);
  int anchor = int(round(n.a*255.0));
  return Cell(tone*0.25,int(round(tag.g*255.0)),tag.b,int(round(tag.a*255.0)),n.xyz*2.0-1.0,ivec2(anchor&7,anchor>>3),depth);
}
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  float x = abs(vUv.x*2.0-1.0);
  float top = mix(uStageTop,1.0,smoothstep(uCopyHalf,uCopyHalf+0.09,x));
  float fade = (1.0-smoothstep(top-0.048,top,vUv.y))*smoothstep(0.0,0.114,vUv.y);
  fade *= 1.0-smoothstep(0.8*uSideHalf,uSideHalf,x);
  if(fade<=0.0){result=vec4(GROUND,1.0);return;}
  Cell c=readCell(p);
  float tone=c.tone;
  if (c.part!=0){
    bool halo=false, rim=false;
    float crease=0.0;
    for(int i=0;i<4;i++){
      Cell other=readCell(p+adjacent[i]);
      if(other.part==0)rim=true;
      if(other.part!=c.part && other.depth<c.depth-0.00002)halo=true;
      crease=max(crease,1.0-dot(c.normal,other.normal));
    }
    if(c.part<64 && crease>0.35)tone=max(tone,0.8);
    if(halo)tone=0.0;
    if(rim)tone=1.0;
  }
  tone *= fade;
  float th=bayer8(p-c.anchor);
  vec3 ink=tone>th?PAPER:GROUND;
  if(c.colour>th || texture(uTrail,vUv).r>bayer8(p)){
    float level=clamp(tone,0.0,1.0)*4.0;
    int i=int(floor(level))+(fract(level)>th?1:0);
    ink=i==0?GROUND:texelFetch(uPalette,ivec2(4-i,c.row),0).rgb;
  }
  result=vec4(ink,1.0);
}`;

function paletteTexture() {
  const bytes = new Uint8Array(
    INKS.slice(8).flatMap(hex => {
      const rgb = Number.parseInt(hex.slice(1), 16);
      return [rgb >>> 16, (rgb >>> 8) & 255, rgb & 255, 255];
    }),
  );
  const palette = new DataTexture(bytes, 4, 6, RGBAFormat, UnsignedByteType);
  palette.colorSpace = NoColorSpace;
  palette.minFilter = palette.magFilter = NearestFilter;
  palette.needsUpdate = true;
  return palette;
}
function trailBuffer() {
  return new WebGLRenderTarget(160, 56, {
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    format: RGBAFormat,
    depthBuffer: false,
  });
}
export function createPost(renderer: WebGLRenderer) {
  const palette = paletteTexture();
  const gbuffer = new WebGLRenderTarget(2, 2, {
    count: 2,
    type: UnsignedByteType,
    format: RGBAFormat,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    depthBuffer: true,
    depthTexture: new DepthTexture(2, 2, UnsignedIntType),
  });
  let previous = trailBuffer(),
    next = trailBuffer();
  const trail = {
    uHistory: { value: previous.texture },
    uDecay: { value: 1 },
    uAspect: { value: 1 },
    uInside: { value: false },
    uPrev: { value: new Vector2() },
    uPointer: { value: new Vector2() },
  };
  const composite = {
    uPalette: { value: palette },
    uTrail: { value: next.texture },
    uColor: { value: gbuffer.textures[0]! },
    uNormal: { value: gbuffer.textures[1]! },
    uDepth: { value: gbuffer.depthTexture },
    uStageTop: { value: STAGE_TOP },
    uCopyHalf: { value: 1 },
    uSideHalf: { value: 1 },
  };
  const triangle = new BufferGeometry();
  triangle.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  const pass = (fragmentShader: string, uniforms: ShaderMaterial["uniforms"]) =>
    new ShaderMaterial({
      glslVersion: GLSL3,
      vertexShader,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    });
  const stamp = pass(trailShader, trail),
    resolve = pass(compositeShader, composite);
  const screen = new Scene(),
    camera = new Camera(),
    quad = new Mesh(triangle, stamp);
  quad.frustumCulled = false;
  screen.add(quad);
  function resize(
    cols: number,
    rows: number,
    bounds: { copyHalf: number; sideHalf: number },
  ) {
    gbuffer.setSize(cols * 2, rows * 2);
    if (gbuffer.depthTexture) {
      gbuffer.depthTexture.image.width = cols * 2;
      gbuffer.depthTexture.image.height = rows * 2;
    }
    trail.uAspect.value = cols / rows;
    composite.uCopyHalf.value = bounds.copyHalf;
    composite.uSideHalf.value = bounds.sideHalf;
  }
  function render(
    scene: Scene,
    view: Camera,
    dt: number,
    from: Vector2,
    to: Vector2,
    inside: boolean,
    clear: boolean,
  ) {
    renderer.setRenderTarget(gbuffer);
    renderer.render(scene, view);
    trail.uHistory.value = previous.texture;
    trail.uDecay.value = clear ? 0 : Math.exp(-dt / 0.9);
    trail.uInside.value = inside;
    trail.uPrev.value.copy(from);
    trail.uPointer.value.copy(to);
    quad.material = stamp;
    renderer.setRenderTarget(next);
    renderer.render(screen, camera);
    composite.uTrail.value = next.texture;
    quad.material = resolve;
    renderer.setRenderTarget(null);
    renderer.render(screen, camera);
    [previous, next] = [next, previous];
  }
  function dispose() {
    for (const resource of [
      stamp,
      resolve,
      triangle,
      palette,
      previous,
      next,
      gbuffer,
    ])
      resource.dispose();
  }
  return { resize, render, dispose };
}
