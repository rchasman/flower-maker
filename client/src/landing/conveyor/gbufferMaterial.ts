import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  GLSL3,
  NoBlending,
  ShaderMaterial,
  Vector3,
} from "three";
import type { PlantMeshData } from "./flowerGeometry.ts";

const settings = {
  glslVersion: GLSL3,
  blending: NoBlending,
  depthTest: true,
  depthWrite: true,
  side: DoubleSide,
};
const outputs = `
layout(location = 0) out vec4 gColor;
layout(location = 1) out vec4 gNormal;
void writeCell(float tone, float row, float colour, float part, vec3 n, float anchor) {
  gColor = vec4(tone, row / 255.0, colour, part / 255.0);
  gNormal = vec4(n * 0.5 + 0.5, anchor / 255.0);
}`;

export function botanicalGeometry(data: PlantMeshData) {
  const geometry = new BufferGeometry();
  const attrs = {
    position: data.pos0,
    aPosHalf: data.posHalf,
    aPos1: data.pos1,
    normal: data.nrm0,
    aNrmHalf: data.nrmHalf,
    aNrm1: data.nrm1,
  };
  for (const [name, array] of Object.entries(attrs))
    geometry.setAttribute(name, new BufferAttribute(array, 3));
  const tags = {
    aPartId: data.partId,
    aInkRow: data.inkRow,
    aPetalDelay: data.petalDelay,
    aColorHeight: data.colorHeight,
  };
  for (const [name, array] of Object.entries(tags))
    geometry.setAttribute(name, new BufferAttribute(array, 1));
  geometry.setIndex(new BufferAttribute(data.indices, 1));
  return geometry;
}

export function botanicalMaterial(slot: number, height: number, wrap = false) {
  const uniforms = {
    uBloom: { value: 0 },
    uColour: { value: 1 },
    uSlotBasePart: { value: 64 + slot * 16 },
    uBayerAnchor: { value: 0 },
    uSwayX: { value: 0 },
    uSwayZ: { value: 0 },
    uPlantHeight: { value: height },
    uWrapClose: { value: 0 },
    uOpacity: { value: 1 },
  };
  const material = new ShaderMaterial({
    ...settings,
    uniforms,
    defines: wrap ? { WRAP: 1 } : {},
    vertexShader: `
 in vec3 aPosHalf, aPos1, aNrmHalf, aNrm1;
 in float aPartId, aInkRow, aPetalDelay, aColorHeight;
 uniform float uBloom, uColour, uSlotBasePart, uSwayX, uSwayZ, uPlantHeight, uWrapClose;
 out vec3 vNormal;
 flat out float vPart, vRow;
 out float vColour;
 void main(){
 #ifdef WRAP
   vec3 p = mix(position, aPos1, uWrapClose);
   vec3 n = normalize(mix(normal, aNrm1, uWrapClose));
 #else
   float b = clamp((uBloom - aPetalDelay) / max(0.05, 1.0 - aPetalDelay), 0.0, 1.0);
   float w0 = (1.0 - b) * (1.0 - 2.0 * b), w1 = 4.0 * b * (1.0 - b), w2 = b * (2.0 * b - 1.0);
   vec3 p = w0 * position + w1 * aPosHalf + w2 * aPos1;
   vec3 n = normalize(w0 * normal + w1 * aNrmHalf + w2 * aNrm1);
   float h = p.y / uPlantHeight;
   p.xz += vec2(uSwayX,uSwayZ) * h * h;
 #endif
   vNormal = normalMatrix * n;
   vPart = aPartId + uSlotBasePart;
   vRow = aInkRow;
   if (uColour <= 0.001) vColour = 0.0;
   else if (uColour >= 0.999) vColour = 1.0;
   else vColour = smoothstep(aColorHeight - 0.16, aColorHeight + 0.14, uColour * 1.18 - 0.09);
   gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.0);
 }`,
    fragmentShader: `
 ${outputs}
 in vec3 vNormal;
 flat in float vPart, vRow;
 in float vColour;
 uniform float uBayerAnchor, uOpacity;
 void main(){
   if (uOpacity < 1.0 && uOpacity <= fract(dot(floor(gl_FragCoord.xy),vec2(0.3183,0.7549)))) discard;
   vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
   float key = dot(n,normalize(vec3(-0.65,0.85,0.55)));
   float lift = 0.12 * pow(1.0-abs(n.z),2.0);
   float light = clamp(0.27 + key * 0.7 + lift,0.0,1.0);
   float tone = vRow < 0.5 ? mix(0.38,0.82,light) : mix(0.55,0.95,light);
   writeCell(tone,vRow,vColour,vPart,n,uBayerAnchor);
 }`,
  });
  return { material, uniforms };
}
export function machineMaterial() {
  const uniforms = {
    uShadows: { value: Array.from({ length: 16 }, () => new Vector3()) },
    uShadowCount: { value: 0 },
  };
  const material = new ShaderMaterial({
    ...settings,
    uniforms,
    vertexShader: `
 in float aPartId;
 out vec3 vNormal, vWorld;
 flat out float vPart;
 void main(){
   vec4 p = vec4(position,1.0);
   vec3 n = normal;
   #ifdef USE_INSTANCING
     p = instanceMatrix * p;
     n = mat3(instanceMatrix) * n;
   #endif
   vPart = aPartId;
   vWorld = (modelMatrix * p).xyz;
   vNormal = normalMatrix * n;
   gl_Position = projectionMatrix * viewMatrix * vec4(vWorld,1.0);
 }`,
    fragmentShader: `
 ${outputs}
 in vec3 vNormal, vWorld;
 flat in float vPart;
 uniform vec3 uShadows[16];
 uniform int uShadowCount;
 void main(){
   vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
   float key = max(0.0,dot(n,normalize(vec3(-0.6,0.9,0.25))));
   float tone = 0.055 + 0.38 * key;
   if (vPart == 0.0) tone = 0.045 * (1.0-smoothstep(0.3,1.7,abs(vWorld.z)));
   if (vPart <= 2.0) {
     for (int i=0;i<uShadowCount;i++) {
       vec3 s = uShadows[i];
       tone *= mix(0.12,1.0,smoothstep(0.0,max(0.001,s.z),distance(vWorld.xz,s.xy)));
     }
   }
   writeCell(tone,0.0,0.0,vPart,n,0.0);
 }`,
  });
  return { material, uniforms };
}
export function pollenMaterial() {
  return new ShaderMaterial({
    ...settings,
    vertexShader: `
 in float aOpacity;
 out float vOpacity;
 void main(){
   vOpacity = aOpacity;
   gl_PointSize = 3.0;
   gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
 }`,
    fragmentShader: `
 ${outputs}
 in float vOpacity;
 void main(){
   if (distance(gl_PointCoord,vec2(0.5)) > vOpacity * 0.55 || vOpacity < 0.12) discard;
   writeCell(0.95,1.0,1.0,254.0,vec3(0.0,0.0,1.0),0.0);
 }`,
  });
}
