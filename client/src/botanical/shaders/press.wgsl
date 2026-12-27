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

// Packed RGBA inks and Q10 tone deltas mirror lighting.ts.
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
    let index = mark.x & 0x7fffffffu;
    if index >= view.x * view.y { return; }
    if (mark.x >> 31u) != 0u && atomicLoad(&visibility[index]) >= PLANT_KEY { return; }
    textureStore(resolved,vec2i(i32(index%view.x),i32(index/view.x)),unpack4x8unorm(mark.y));
}
