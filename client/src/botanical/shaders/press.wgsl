struct Plant {
    foot: vec2i, tile: u32, seed: u32,
    origin: vec2i, size: vec2i, lookup: i32, thresholds: i32,
    effects: u32, bioColor: u32, bioCore: u32, auraInk: u32, auraParams: u32, receiver: i32, groundY: i32,
}
struct Light {
    mode: i32, beamShift: i32, ptrX: i32, ptrY: i32,
    r2: i32, pulse: i32, w: i32, h: i32,
}
@group(0) @binding(0) var<uniform> view: vec4u;
@group(0) @binding(1) var<storage, read> plates: array<u32>;
@group(0) @binding(2) var<storage, read> ramps: array<u32>;
@group(0) @binding(3) var<storage, read> plants: array<i32>;
@group(0) @binding(4) var<storage, read_write> visibility: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read> ground: array<u32>;
@group(0) @binding(6) var<storage, read> noise: array<u32>;
@group(0) @binding(7) var<storage, read> marks: array<vec2u>;
@group(0) @binding(8) var resolved: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(9) var<uniform> light: Light;
@group(0) @binding(10) var<storage, read> fields: array<u32>;

@group(0) @binding(11) var<uniform> emitters: array<vec4i, 18>;
const PLANT_KEY = 262144u;
const PLANT_WORDS = 20;
const MARK_GROUND = 0x80000000u;
const MARK_YIELD_AURA = 0x40000000u;
fn ew(k: i32) -> i32 { return emitters[k >> 2u][k & 3]; }
fn plantAt(index: u32) -> Plant {
    let k = i32(index)*PLANT_WORDS;
    return Plant(vec2i(plants[k],plants[k+1]), u32(plants[k+2]), u32(plants[k+3]),
        vec2i(plants[k+4],plants[k+5]), vec2i(plants[k+6],plants[k+7]),
        plants[k+8],plants[k+9],u32(plants[k+10]),u32(plants[k+11]),
        u32(plants[k+12]),u32(plants[k+13]),u32(plants[k+14]),plants[k+18],plants[k+19]);
}
fn grainAt(q: vec2i, seed: u32) -> i32 {
    let p = vec2u(q) + vec2u(seed, seed >> 8u);
    return i32(noise[(p.x & 63u) + (p.y & 63u)*64u]);
}
fn sway(p: Plant, row: i32) -> i32 {
    return plants[p.lookup+p.size.x+2*row+1];
}
fn texelAt(p: Plant, offset: vec2i) -> vec2i {
    return vec2i(plants[p.lookup+offset.x],plants[p.lookup+p.size.x+2*offset.y]);
}
fn materialAt(p: Plant, q: vec2i) -> u32 {
    if any(q < vec2i(0)) || any(q >= vec2i(160,192)) { return 0u; }
    return plates[30720u*p.tile + u32(q.y)*160u + u32(q.x)];
}
fn opaque(plant: Plant, q: vec2i) -> bool {
    return materialAt(plant,q) != 0u && grainAt(q,plant.seed) < (plant.thresholds & 65535);
}
@compute @workgroup_size(8,8)
fn splatShadow(@builtin(global_invocation_id) id: vec3u) {
    let plantIdx = id.z / 3u;
    let castSlot = id.z % 3u;
    let plant = plantAt(plantIdx);
    let offset = vec2i(id.xy);
    if any(offset >= plant.size) { return; }
    let word = plants[i32(plantIdx)*PLANT_WORDS+15+i32(castSlot)];
    let density = (word >> 16u) & 255;
    if density == 0 { return; }
    let strength = min(256,2*density);
    let shear = vec2i((word & 255)-128,((word >> 8u) & 255)-128);
    // Invocation rows start at the bounding box, not the foot.
    let local = plant.origin + offset;
    let up = max(0, plant.groundY - plant.foot.y - local.y);
    let soft = min(64,up);
    let pixel = vec2i(plant.foot.x + local.x + sway(plant, offset.y), plant.groundY) + (up * shear) / 100;
    if any(pixel < vec2i(0)) || any(pixel >= vec2i(view.xy)) { return; }
    if pixel.y < i32(view.y)*34/100 { return; }
    let q = texelAt(plant,offset);
    if !opaque(plant,q) { return; }
    let edge = i32(fields[30720u*plant.tile + u32(q.y)*160u + u32(q.x)] >> 28u);
    let s = strength - ((strength*edge*soft) >> 11u);
    let level = (2*s + grainAt(pixel,0x54adu)) >> 8u;
    if level != 0 {
        let bit = u32((word >> 24u) & 15);
        atomicOr(&visibility[u32(pixel.y)*view.x+u32(pixel.x)],select(0x200u,0x201u,level==2) << bit);
    }
}
@compute @workgroup_size(8,8)
fn splat(@builtin(global_invocation_id) id: vec3u) {
    let plant = plantAt(id.z);
    let offset = vec2i(id.xy);
    if any(offset >= plant.size) { return; }
    let pixel = plant.foot + plant.origin + offset + vec2i(sway(plant,offset.y),0);
    if any(pixel < vec2i(0)) || any(pixel >= vec2i(view.xy)) { return; }
    if !opaque(plant,texelAt(plant,offset)) { return; }
    atomicMax(&visibility[u32(pixel.y)*view.x+u32(pixel.x)], id.z+PLANT_KEY);
}

// Packed inks mirror LIGHT_INKS in pressConstants.ts.
const GOLD = 0xff7ae4ffu;
const AMBER = 0xff2eabe9u;
const SCARLET = 0xff3653f0u;
const MOON = 0xffffc6b9u;
const INDIGO = 0xffe48779u;
const NIGHT = 0xff42361au;
fn mixInk(c: u32, ink: u32, weight: i32) -> u32 {
    let a = u32(weight);
    let rb = ((c & 0xff00ffu)*(256u-a) + (ink & 0xff00ffu)*a) >> 8u;
    let g = ((c & 0xff00u)*(256u-a) + (ink & 0xff00u)*a) >> 8u;
    return 0xff000000u | (rb & 0xff00ffu) | (g & 0xff00u);
}
fn beamAt(x: i32, y: i32) -> i32 {
    let phase = (2*x+y+light.beamShift) & 255;
    let wave = 256-2*abs(phase-128);
    return (wave*(256-128*y/light.h)) >> 8u;
}
fn lanternAt(x: i32, y: i32) -> i32 {
    let dx = x-light.ptrX;
    let dy = y-light.ptrY;
    let d2 = dx*dx+dy*dy;
    if d2 < light.r2 { return ((light.r2-d2)*256)/light.r2; }
    return 0;
}
fn shimmer(y: i32) -> i32 {
    return max(0,24-abs(((y+light.beamShift) & 127)-64));
}
fn lightToneDelta(mode: i32, x: i32, y: i32, organ: u32, ramp: u32, rim: bool) -> i32 {
    if mode == 1 {
        if organ == 4u { return select(-240,-430,rim); }
        return select(95,-190,rim);
    }
    if mode == 2 { return -((260*beamAt(x,y)) >> 8u); }
    if mode == 3 { return 260-((420*lanternAt(x,y)) >> 8u); }
    if mode == 4 { return 140-select(0,210,rim)-select(0,240,ramp==4u || ramp==5u)-shimmer(y); }
    if mode == 5 { return select(380,-420,rim); }
    return 0;
}
fn plantLight(c: u32, x: i32, y: i32, organ: u32, ramp: u32, rim: bool, grain: i32) -> u32 {
    if light.mode == 1 && organ == 4u && rim && grain < 96 { return GOLD; }
    if light.mode == 3 {
        let fall = lanternAt(x,y);
        if organ == 2u && grain < (fall >> 3u) { return GOLD; }
        return mixInk(c,GOLD,fall >> 2u);
    }
    if light.mode == 4 {
        let bright = rim || ramp == 4u || ramp == 5u;
        return mixInk(c,select(INDIGO,MOON,bright),88+shimmer(y));
    }
    if light.mode == 5 && rim { return mixInk(c,select(SCARLET,GOLD,grain<48),212); }
    return c;
}
fn groundLight(c: u32, x: i32, y: i32) -> u32 {
    let grain = grainAt(vec2i(x,y),0u);
    if light.mode == 2 {
        let beam = beamAt(x,y);
        if grain < beam { return mixInk(c,select(AMBER,GOLD,grain<48),beam >> 2u); }
    }
    if light.mode == 3 {
        let fall = lanternAt(x,y);
        return mixInk(c,GOLD,(fall*(96+(light.pulse >> 3u))) >> 8u);
    }
    if light.mode == 4 {
        let night = mixInk(c,NIGHT,144);
        return mixInk(night,INDIGO,14+shimmer(y));
    }
    if light.mode == 5 {
        let dx = x-((light.w*3) >> 2u);
        let dy = y-(light.h >> 2u);
        let radius = max(5,min(light.w,light.h) >> 3u);
        let band = abs(dx*dx+dy*dy-radius*radius)/radius;
        return mixInk(c,SCARLET,max(0,70+(light.pulse >> 3u)-band*3));
    }
    return c;
}
fn falloff(d2: i32, r2: i32, inv: i32) -> i32 {
    if d2 >= r2 { return 0; }
    let q = ((r2-d2)*inv) >> 16u;
    return (q*q) >> 8u;
}
fn reach(d2: i32, r2: i32) -> i32 {
    return r2*512/(2*r2+d2);
}
fn turnAt(dx: i32, dy: i32) -> i32 {
    let p = dy*128/max(1,abs(dx)+abs(dy));
    return select(256-p,p,dx>=0);
}
fn emitInk(k: i32, dx: i32, dy: i32, f: i32, grain: i32) -> u32 {
    if ((ew(k+5) >> 8u) & 3) != 2 { return u32(ew(k+4)); }
    let phase = (turnAt(dx,dy)+((256-f) >> 1u)+ew(1)+(grain >> 3u)) & 255;
    return u32(ew(2+((phase*5) >> 8u)));
}
fn castLevel(key: u32, bit: u32) -> i32 {
    return i32(((key >> bit) & 1u) + ((key >> (bit + 9u)) & 1u));
}
fn emitGround(base: u32, pixel: vec2i, key: u32) -> u32 {
    var budget = 144;
    let pool = 4 - castLevel(key,0u);
    var c = base;
    for (var i=0; i<ew(0) && budget>0; i++) {
        let k = 8+i*8;
        let dx = pixel.x-ew(k+2);
        let dz = 2*(pixel.y-ew(k+3));
        let d2 = dx*dx+dz*dz;
        let f = falloff(d2,ew(k+6),ew(k+7));
        if f == 0 { continue; }
        let mode = (ew(k+5) >> 8u) & 3;
        let grain = grainAt(pixel,u32(i*0x0b11));
        var lum = (f*(ew(k+5) & 255)) >> 8u;
        if mode == 1 { lum = (lum*(256-8*abs((turnAt(dx,dz) & 31)-16))) >> 8u; }
        let full = min(budget,(lum*select(88,144,grain<lum)) >> 8u);
        budget -= full;
        let w = select((full*pool*(2-castLevel(key,u32(i+1)))) >> 3u,full,mode==3);
        if w == 0 { continue; }
        let tint = select(emitInk(k,dx,dz,f,grain),0xff040404u,mode==3);
        c = mixInk(c,tint,w);
    }
    return c;
}
const FACE_X = array<i32,16>(64,59,45,24,0,-24,-45,-59,-64,-59,-45,-24,0,24,45,59);
struct Incident { key: i32, shade: i32, tint: u32 }
fn emitPlant(plant: Plant, pixel: vec2i, u: i32, face: i32, edge: i32, organ: u32, grain: i32) -> Incident {
    let own = plant.receiver & 255;
    let mask = (plant.receiver >> 8u) & 255;
    let far = (plant.receiver >> 16u) & 255;
    let nx = (FACE_X[face]*edge+clamp(u,-48,48)*(16-edge)) >> 4u;
    let ny = (FACE_X[(face+12) & 15]*edge-16*(16-edge)) >> 4u;
    let nz = 40-2*edge;
    var key = 0;
    var shade = ew(1) >> 8u;
    var rgb = vec3i(0);
    for (var i=0; i<ew(0); i++) {
        if ((mask >> u32(i)) & 1) == 0 { continue; }
        let k = 8+i*8;
        let mode = (ew(k+5) >> 8u) & 3;
        let mine = (own >> u32(i)) & 1;
        if mine != 0 && (organ >= 4u || mode == 3) { continue; }
        let depth = ew(k+3)-plant.groundY;
        let dz = 2*depth;
        let dx = ew(k)-pixel.x;
        let dy = ew(k+1)-pixel.y-depth;
        let d2 = dx*dx+dy*dy+dz*dz;
        let f = falloff(d2,ew(k+6),ew(k+7));
        var lum = (f*(ew(k+5) & 255)) >> 8u;
        if ((far >> u32(i)) & 1) != 0 {
            let steady = (ew(k+5) >> 16u) & 255;
            lum = max(lum,(((reach(d2,ew(k+6))*3) >> 2u)*steady) >> 8u);
        }
        lum >>= u32(mine);
        if lum == 0 { continue; }
        if mode == 3 { shade += lum; continue; }
        let mx = max(abs(dx),max(abs(dy),abs(dz)));
        let len = max(1,mx+(((abs(dx)+abs(dy)+abs(dz)-mx)*3) >> 3u));
        let facing = clamp((nx*dx+ny*dy+nz*dz)/len,-64,64);
        let w = (lum*(64+((max(0,facing)*5) >> 1u))) >> 8u;
        shade += (lum*max(0,-facing)) >> 6u;
        let ink = emitInk(k,-dx,-dy,f,grain);
        key += w;
        rgb += w*vec3i(vec3u(ink,ink >> 8u,ink >> 16u) & vec3u(255u));
    }
    let tint = vec3u(rgb/max(1,key));
    return Incident(min(255,key),min(255,shade),0xff000000u | tint.r | (tint.g << 8u) | (tint.b << 16u));
}
const PEARLS = array<u32,4>(0xffc4acffu,0xffda9bffu,0xffffc6b9u,0xff96e6c1u);
fn plantInk(plant: Plant, pixel: vec2i) -> u32 {
    var offset = pixel - plant.foot - plant.origin;
    offset.x -= sway(plant,offset.y);
    let q = texelAt(plant,offset);
    let m = materialAt(plant,q);
    let grain = grainAt(q,plant.seed);
    let glow = plant.thresholds >> 16u;
    let f = fields[30720u*plant.tile + u32(q.y)*160u + u32(q.x)];
    let organ = (m >> 12u) & 15u;
    let ramp = (m >> 8u) & 7u;
    let pulse = i32(plant.effects & 255u);
    let pattern = (plant.effects >> 8u) & 255u;
    let phase = i32((plant.effects >> 16u) & 255u);
    let strength = i32(plant.effects >> 24u);
    let edge = i32(f >> 28u);
    let face = i32((f >> 24u) & 15u);
    let rim = edge == 15;
    let auraStrength = i32(plant.auraParams & 255u);
    let auraDir = i32((plant.auraParams >> 8u) & 255u);
    let auraLift = i32((plant.auraParams >> 16u) & 255u);
    let auraDim = i32(plant.auraParams >> 24u);
    let turn = select(abs(((face-auraDir+8) & 15)-8),0,auraDir>15);
    let rimLight = ((auraStrength*edge*(256-28*turn)) >> 12u) >> select(0u,1u,organ<4u);
    let emitting = pattern != 0u && pulse > 0;
    let clock = select(light.beamShift,(light.beamShift*3) & 255,pattern==2u);
    let waveFloor = select(160,64,pattern==2u);
    let wave = abs(((i32(f >> 8u)-clock) & 255)-128);
    let gain = waveFloor+((wave*(256-waveFloor)) >> 7u);
    var e = select(0,(((i32(f & 255u)*pulse) >> 8u)*gain) >> 8u,emitting);
    e = min(255,(e+(grain >> 3u)) & ~31);
    let delta0 = lightToneDelta(light.mode,pixel.x,pixel.y,organ,ramp,rim)-glow*3
        + ((auraDim*(15-edge)) >> 3u) - ((rimLight*auraLift) >> 7u)
        + select(0,(pulse*72) >> 8u,emitting) - ((e*300) >> 8u);
    let outlined = (m & 4u) != 0u && delta0 >= 0;
    var incident = Incident(0,0,0u);
    if ew(0) > 0 { incident = emitPlant(plant,pixel,offset.x+plant.origin.x,face,edge,organ,grain); }
    let delta = delta0 + ((incident.shade*220) >> 8u) - ((incident.key*300) >> 8u);
    var step = m & 3u;
    if delta != 0 { step = u32(clamp(((i32(m) >> 16u)+3*delta+1023) >> 10u,0,3)); }
    let c = select(ramps[plant.tile*32u+ramp*4u+step],0xff040404u,outlined);
    var ink = plantLight(c,pixel.x,pixel.y,organ,ramp,rim,grain);
    if rimLight != 0 { ink = mixInk(ink,plant.auraInk,(rimLight*176) >> 8u); }
    if incident.key != 0 && !outlined {
        var w = min(128,(incident.key*(40+24*(3-i32(step))+2*edge)) >> 8u);
        if grain >= incident.key { w >>= 1u; }
        ink = mixInk(ink,incident.tint,w);
    }
    if strength > 0 && organ == 4u {
        let film = (i32((f >> 16u) & 255u)+phase+(grain >> 4u)) & 255;
        let index = film >> 6u;
        let pearl = mixInk(PEARLS[index],PEARLS[(index+1) & 3],(film & 63) << 2u);
        ink = mixInk(ink,pearl,(strength*(36+6*edge+22*(3-i32(step)))) >> 8u);
    }
    if e > 0 { ink = mixInk(ink,plant.bioColor,min(224,e+(e >> 1u))); }
    if e > 191 { ink = mixInk(ink,plant.bioCore,(e-191)*2); }
    return ink;
}
@compute @workgroup_size(8,8)
fn resolve(@builtin(global_invocation_id) id: vec3u) {
    if any(id.xy >= view.xy) { return; }
    let index = id.y*view.x + id.x;
    let key = atomicLoad(&visibility[index]);
    var color = ground[index];
    if key >= PLANT_KEY {
        color = plantInk(plantAt(key-PLANT_KEY),vec2i(id.xy));
    } else {
        var cover = 0;
        if (key & 511u) != 0u { cover = 2; }
        else if key != 0u { cover = 1; }
        if cover != 0 { color = mixInk(color,0xff040404u,56*cover); }
        if light.mode >= 2 { color = groundLight(color,i32(id.x),i32(id.y)); }
        let horizon = view.y*34u/100u;
        if id.y >= horizon && ew(0) > 0 {
            let ambient = (ew(7) >> 24u) & 255;
            if ambient != 0 {
                let w = (ambient*min(16,i32(id.y-horizon))) >> 4u;
                color = mixInk(color,u32(ew(7)),(w*(4-cover)) >> 2u);
            }
            color = emitGround(color,vec2i(id.xy),key);
        }
    }
    textureStore(resolved,vec2i(id.xy),unpack4x8unorm(color));
}
@compute @workgroup_size(64)
fn stampMarks(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= view.z { return; }
    let mark = marks[id.x];
    let index = mark.x & ~MARK_GROUND;
    if index >= view.x * view.y { return; }
    if (mark.x & MARK_GROUND) != 0u && atomicLoad(&visibility[index]) >= PLANT_KEY { return; }
    textureStore(resolved,vec2i(i32(index%view.x),i32(index/view.x)),unpack4x8unorm(mark.y));
}

// Scalar layout matches the 26 words per job packed by webgpuPress.ts.
struct Aura {
    kind: f32, left: f32, right: f32, top: f32, bottom: f32,
    footX: f32, footY: f32, growth: f32, dx: f32, dy: f32,
    radius: f32, time: f32, strength: f32, minY: f32,
    crownTop: f32, crownBottom: f32, cx: f32, cy: f32, halfWidth: f32,
    gx: f32, gy: f32, gw: f32, gh: f32, rowBase: f32, distSlot: f32, heatBase: f32,
}
@group(0) @binding(12) var<storage, read> auraDescs: array<Aura>;
@group(0) @binding(13) var<storage, read> auraRows: array<i32>;
@group(0) @binding(14) var<storage, read> auraDists: array<u32>;
@group(0) @binding(15) var<storage, read> auraHeats: array<vec4f>;
@group(0) @binding(16) var<storage, read_write> auraVis: array<atomic<u32>>;
@group(0) @binding(17) var<storage, read> auraInks: array<u32>;

fn markLight(c: u32, x: i32, y: i32) -> u32 {
    switch light.mode {
        case 1: { return mixInk(c,GOLD,28); }
        case 2: { return mixInk(c,GOLD,beamAt(x,y) >> 2u); }
        case 3: {
            let fall = lanternAt(x,y);
            return mixInk(mixInk(c,0xff090909u,128-(fall >> 1u)),GOLD,fall >> 2u);
        }
        case 4: { return mixInk(c,INDIGO,96+(shimmer(y) >> 1u)); }
        case 5: { return mixInk(mixInk(c,0xff090909u,96),SCARLET,72); }
        default: { return c; }
    }
}

// Grain is screen-anchored; the interpolated value noise is in plate space.
fn auraGrain(p: vec2i, seed: u32) -> f32 { return (f32(grainAt(p,seed))+0.5)/256.0; }
fn lattice(p: vec2i) -> f32 { return f32(grainAt(p,0u))/255.0; }
fn n(x: f32, y: f32) -> f32 {
    let p = vec2f(x,y);
    let i = vec2i(floor(p));
    let u = smoothstep(vec2f(0),vec2f(1),fract(p));
    return mix(mix(lattice(i),lattice(i+vec2i(1,0)),u.x),
               mix(lattice(i+vec2i(0,1)),lattice(i+vec2i(1)),u.x),u.y);
}
fn fbm(x: f32, y: f32) -> f32 {
    return (n(x,y)+0.5*n(2*x+17,2*y)+0.25*n(4*x+41,4*y))/1.75;
}
fn distAt(f: Aura, p: vec2f) -> f32 {
    let rounded = vec2i(floor(p+0.5))+56;
    let q = clamp(rounded,vec2i(0),vec2i(271,303));
    let index = u32(q.y*272+q.x);
    let pair = auraDists[u32(f.distSlot)*41344u+(index >> 1u)];
    let d = f32((pair >> ((index & 1u)*16u)) & 65535u)/5.0;
    if any(q != rounded) { return d+length(p+56.0-vec2f(q)); }
    return d;
}
fn moonDetail(f: Aura, p: vec2f) -> f32 {
    let dx = distAt(f,p+vec2f(1,0))-distAt(f,p-vec2f(1,0));
    let dy = distAt(f,p+vec2f(0,1))-distAt(f,p-vec2f(0,1));
    let len = length(vec2f(dx,dy));
    if len == 0.0 { return 0.8; }
    return max(0.0,(-0.6*dx-0.8*dy)/len);
}
fn hue(t: f32, grain: f32, size: i32) -> i32 {
    return ((i32(floor(t+grain))%size)+size)%size;
}
struct Dot { density: f32, energy: f32, ramp: i32 }
const EMPTY_DOT = Dot(0,0,0);
const MIST = 0;
const SPARKLE = 1;
const ETHEREAL = 2;
const PRISMATIC = 3;
const SHADOW = 4;
const FLAME = 5;
const FROST = 6;
const ELECTRIC = 7;
const AURORA = 8;
const NEBULA = 9;
const CRYSTAL = 10;
const MOONLIGHT = 11;
const SOLAR = 12;
const VOID_AURA = 13;
const RAINBOW = 14;
const STORM = 15;
const CAPS = array<f32,16>(0.36,0.1,0.42,0.42,0.56,0.6,0.6,0.08,0.46,0.5,0.6,0.58,0.6,0.6,0.55,0.5);

// Each primitive checks its static density ceiling before dynamic noise.
fn plume(f: Aura, p: vec2f, d: f32, threshold: f32) -> Dot {
    var pool = 0.0;
    var source = 1.0;
    if i32(f.kind) == SHADOW { pool = exp(-abs(p.y-188.0)/4.0-d/(0.55*f.radius)); }
    else { source -= 0.78*smoothstep(f.crownBottom,f.crownBottom+f.radius,p.y-2.0); }
    let ceiling = 1.0-max(0.0,d-5.0)/(2.4*f.radius);
    if threshold >= 0.38*pool+0.6*source*pow(ceiling,1.5) { return EMPTY_DOT; }
    let q = (p-vec2f(f.gx,f.gy))*0.5;
    if any(q < vec2f(0)) || any(q+1.0 >= vec2f(f.gw,f.gh)) { return EMPTY_DOT; }
    let stride = u32(f.gw);
    let k = u32(f.heatBase)+u32(q.y)*stride+u32(q.x);
    let uv = fract(q);
    let heat = mix(mix(auraHeats[k],auraHeats[k+1u],uv.x),
                   mix(auraHeats[k+stride],auraHeats[k+stride+1u],uv.x),uv.y);
    let h = heat.x;
    let v = h*sqrt(h)*heat.y*(1.0-(1.0-h)*smoothstep(0.0,1.0,1.2-1.6*heat.z));
    return Dot(0.6*v+0.38*pool,1.35*v+0.4*pool,0);
}
fn veil(f: Aura, p: vec2f, d: f32, threshold: f32, grain: f32) -> Dot {
    let kind = i32(f.kind);
    let r = f.radius;
    let t = f.time;
    if kind == AURORA {
        let v = (f.crownBottom-p.y)/(f.crownBottom-f.crownTop+1.0+1.3*r);
        let sides = 1.0-smoothstep(f.halfWidth,f.halfWidth+r,abs(p.x-f.cx));
        let detail = smoothstep(0.0,1.0,v*6.0)*(1.0-smoothstep(0.52,1.0,v))*sides;
        if threshold >= 0.54*detail { return EMPTY_DOT; }
        let ribbon = n(p.x/6.0+2.0*n(p.x/32.0,p.y/54.0+t*0.2),t*0.32+p.y/110.0);
        let e = detail*(0.3+0.9*ribbon);
        return Dot(0.45*ribbon*e,e,hue(saturate(v*1.2)*3.0,grain,4));
    }
    if kind == STORM {
        if threshold >= 1.0 { return EMPTY_DOT; }
        let h = (f.minY-p.y)/r;
        let billow = fbm(p.x/17.0+t*0.28,p.y/12.0);
        let e = smoothstep(0.0,1.0,(h-0.12)*6.0)*smoothstep(0.0,1.0,(0.52+0.52*billow-h)*6.0)*(0.38+billow);
        return Dot(0.48*e,e,0);
    }
    let fall = exp(-d/r/0.64);
    var rime = 0.0;
    var band = 0.0;
    if kind == FROST {
        rime = 0.6*exp(-d/1.6)*smoothstep(0.0,1.0,1.6*n(p.x/1.7,p.y/1.7)-0.3);
        if threshold >= rime+0.162*fall { return EMPTY_DOT; }
        band = 0.45*smoothstep(0.0,1.0,(p.y-f.crownTop+4.0)/10.0);
    } else {
        band = smoothstep(0.0,1.0,(p.y-188.0+r)/(0.8*r))*smoothstep(0.0,1.0,(194.0-p.y)/6.0);
        if threshold >= 0.36*fall*band { return EMPTY_DOT; }
    }
    let level = select(p.y,p.y-t*4.0,kind == FROST);
    let strata = fbm(p.x/29.0-t*0.43,level/4.8);
    let e = smoothstep(0.0,1.0,strata*1.8-0.32)*fall*band;
    return Dot(rime+0.36*e,2.8*rime+e,0);
}

fn halo(f: Aura, p: vec2f, u: f32, threshold: f32) -> Dot {
    let kind = i32(f.kind);
    let fall = exp(-u/0.6);
    let t = f.time;
    if kind == SPARKLE { return Dot(0.1*fall,fall,0); }
    if kind == ELECTRIC { return Dot(0.08*fall,fall,0); }
    if kind == MOONLIGHT {
        let detail = moonDetail(f,p);
        if threshold >= 0.65*detail*fall { return EMPTY_DOT; }
        let e = fall*detail*(1.1+0.2*n(p.x/22.0+t*0.2,p.y/19.0));
        return Dot(0.5*e,e,0);
    }
    if kind == NEBULA {
        if threshold >= 0.54*fall { return EMPTY_DOT; }
        let warp = fbm(p.x/26.0,p.y/26.0+t*0.2);
        let gas = fbm(p.x/16.0+warp*2.0+t*0.16,p.y/14.0-warp*2.0);
        let e = fall*smoothstep(0.0,1.0,1.9*gas-0.34)*1.35;
        return Dot(0.4*e,e,select(0,1,warp < 0.5));
    }
    if kind == VOID_AURA && u < 0.35 { return Dot(0.6,fall,-1); }
    let delta = p-vec2f(f.cx,f.cy);
    let len = length(delta);
    let dir = delta/select(len,1.0,len == 0.0);
    if kind == SOLAR {
        if threshold >= 0.663*fall { return EMPTY_DOT; }
        let corona = n(5.0*dir.x+t*0.2,5.0*dir.y);
        let e = fall*(1.0+0.44*corona);
        return Dot(0.46*e,e,0);
    }
    let fringeFall = exp(-(u-0.35)*5.0);
    if threshold >= 0.55*fringeFall { return EMPTY_DOT; }
    let fringe = n(8.0*dir.x+u*6.0+t,8.0*dir.y+u*5.0+t);
    let e = smoothstep(0.0,1.0,1.8*fringe-0.34)*fringeFall;
    return Dot(0.55*e,e,0);
}
fn contour(f: Aura, p: vec2f, d: f32, threshold: f32, grain: f32) -> Dot {
    let u = d/f.radius;
    let t = f.time;
    if i32(f.kind) == PRISMATIC {
        let fall = exp(-u/0.6);
        if threshold >= 0.42*fall { return EMPTY_DOT; }
        let phi = d/5.0+0.6*n(p.x/18.0,p.y/18.0)-0.1*t;
        let band = 0.5+0.5*cos(6.283185307*phi);
        return Dot(0.42*fall*band*band*band,fall,hue(phi,grain,5));
    }
    if i32(f.kind) == RAINBOW {
        let detail = moonDetail(f,p);
        if threshold >= 0.528*detail*(1.0-u*0.55) { return EMPTY_DOT; }
        let e = detail*(1.0-u*0.55)*(0.95+0.15*n(p.x/18.0,p.y/18.0+t*0.2));
        return Dot(0.48*e,e,hue(saturate(u*1.18)*4.0,grain,5));
    }
    let fall = exp(-u/0.45);
    if threshold >= 0.8*fall { return EMPTY_DOT; }
    let i = floor(p.x/14.0+0.52*n(p.x/13.0,p.y/12.0));
    let j = floor(p.y/14.0+0.5*n(p.x/11.0+21.0,p.y/15.0));
    let cell = vec2i(i32(i),i32(j));
    let angle = i32(floor(lattice(cell)*2.999));
    var axis = p.y;
    if angle != 0 { axis = 0.5*p.y+select(-0.866,0.866,angle == 1)*p.x; }
    if fract(axis/4.0) >= 0.25 { return EMPTY_DOT; }
    let e = fall*(0.38+0.62*lattice(cell+vec2i(27,0)));
    return Dot(0.8*e,e*(1.25+0.32*sin(t+i*3.0+j)),0);
}

@compute @workgroup_size(8,8)
fn splatAura(@builtin(global_invocation_id) id: vec3u) {
    let f = auraDescs[id.z];
    let q = vec2i(i32(f.left),i32(f.top))+vec2i(id.xy);
    if q.x > i32(f.right) || q.y > i32(f.bottom) { return; }
    let kind = i32(f.kind);
    let cap = min(0.6,CAPS[kind]*f.strength);
    let g = auraGrain(q,0x51a7u);
    if g >= cap { return; }
    let origin = vec2f(f.footX+f32(auraRows[u32(f.rowBase)+id.y]),f.footY);
    let p = vec2f(80,188)+(vec2f(q)-origin)/f.growth;
    if kind == MIST && (p.y < 188.0-f.radius || p.y > 194.0) { return; }
    if kind == STORM && p.y > f.minY-4.0 { return; }
    if kind == AURORA && p.y > f.crownBottom { return; }
    let pluming = kind == ETHEREAL || kind == SHADOW || kind == FLAME;
    let reach = select(f.radius,1.5*f.radius,pluming);
    let d = distAt(f,p);
    if d <= 0.0 || d >= reach { return; }
    let fade = 1.0-smoothstep(0.68,0.97,d/reach);
    if fade <= 0.0 { return; }
    let threshold = g/(fade*f.strength);
    var ink: Dot;
    if pluming { ink = plume(f,p,d,threshold); }
    else if kind == MIST || kind == FROST || kind == AURORA || kind == STORM {
        ink = veil(f,p,d,threshold,auraGrain(q,923u));
    } else if kind == PRISMATIC || kind == RAINBOW || kind == CRYSTAL {
        ink = contour(f,p,d,threshold,auraGrain(q,923u));
    } else { ink = halo(f,p,d/f.radius,threshold); }
    let density = min(cap,ink.density*f.strength*fade);
    if g >= density { return; }
    let value = ink.energy*fade*(1.15-0.6*g/density);
    let step = u32(value <= 0.9)+u32(value <= 0.56)+u32(value <= 0.26);
    let slot = select(4u*u32(ink.ramp)+step,20u,ink.ramp < 0);
    let pixel = vec2u(q+vec2i(i32(f.dx),i32(f.dy)));
    atomicMax(&auraVis[pixel.y*view.x+pixel.x],((id.z+1u) << 5u) | slot);
}

// A rear ground mark reserves 1 for gust occupancy; foreground marks win
// every atomicMax. Ordinary aura winners start at 32.
@compute @workgroup_size(64)
fn stampPreMarks(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= view.z { return; }
    let mark = marks[id.x];
    let index = mark.x & ~(MARK_GROUND | MARK_YIELD_AURA);
    if index >= view.x*view.y { return; }
    let behind = (mark.x & MARK_GROUND) != 0u;
    atomicStore(&auraVis[index],select(0xffffffffu,1u,behind));
    if behind && atomicLoad(&visibility[index]) >= PLANT_KEY { return; }
    textureStore(resolved,vec2i(i32(index%view.x),i32(index/view.x)),unpack4x8unorm(mark.y));
}
@compute @workgroup_size(8,8)
fn stampAura(@builtin(global_invocation_id) id: vec3u) {
    if any(id.xy >= view.xy) { return; }
    let index = id.y*view.x+id.x;
    let val = atomicLoad(&auraVis[index]);
    if val < 32u || val == 0xffffffffu || atomicLoad(&visibility[index]) >= PLANT_KEY { return; }
    let order = (val >> 5u)-1u;
    let slot = val & 31u;
    var color = 0xff040404u;
    if slot < 20u { color = auraInks[order*20u+slot]; }
    if light.mode != 0 { color = markLight(color,i32(id.x),i32(id.y)); }
    textureStore(resolved,vec2i(id.xy),unpack4x8unorm(color));
}
@compute @workgroup_size(64)
fn stampPostMarks(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= view.z { return; }
    let mark = marks[id.x];
    let index = mark.x & ~(MARK_GROUND | MARK_YIELD_AURA);
    if index >= view.x*view.y { return; }
    let prior = atomicLoad(&auraVis[index]);
    if (mark.x & MARK_YIELD_AURA) != 0u && prior != 0u { return; }
    if (mark.x & MARK_GROUND) != 0u && (prior == 0xffffffffu || atomicLoad(&visibility[index]) >= PLANT_KEY) { return; }
    textureStore(resolved,vec2i(i32(index%view.x),i32(index/view.x)),unpack4x8unorm(mark.y));
}
