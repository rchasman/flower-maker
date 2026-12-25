struct Plant {
    foot: vec2i, tile: u32, seed: u32,
    origin: vec2i, size: vec2i, lookup: i32, thresholds: i32,
    effects: u32, bioColor: u32, bioCore: u32, auraInk: u32, auraParams: u32,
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

fn plantAt(index: u32) -> Plant {
    let k = i32(index)*15;
    return Plant(vec2i(plants[k],plants[k+1]), u32(plants[k+2]), u32(plants[k+3]),
        vec2i(plants[k+4],plants[k+5]), vec2i(plants[k+6],plants[k+7]),
        plants[k+8],plants[k+9],u32(plants[k+10]),u32(plants[k+11]),
        u32(plants[k+12]),u32(plants[k+13]),u32(plants[k+14]));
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
fn opaque(plant: Plant, offset: vec2i) -> bool {
    let q = texelAt(plant,offset);
    return materialAt(plant,q) != 0u && grainAt(q,plant.seed) < (plant.thresholds & 65535);
}
@compute @workgroup_size(8,8)
fn splatShadow(@builtin(global_invocation_id) id: vec3u) {
    let plant = plantAt(id.z);
    let offset = vec2i(id.xy);
    if any(offset >= plant.size) { return; }
    var shear = vec2i(56,22);
    if light.mode == 3 {
        let d = plant.foot-vec2i(light.ptrX,light.ptrY);
        let dist = max(24,abs(d.x)+abs(d.y));
        shear = vec2i(clamp(d.x*85/dist,-85,85),clamp(14+d.y*32/dist,6,38));
    } else if light.mode == 5 {
        shear = vec2i(-72,26);
    }
    // Invocation rows start at the bounding box, not the foot.
    let local = plant.origin + offset;
    let up = max(0,-local.y);
    let pixel = plant.foot + vec2i(local.x+sway(plant,offset.y),0) + (up*shear)/100;
    if any(pixel < vec2i(0)) || any(pixel >= vec2i(view.xy)) { return; }
    if pixel.y < max(i32(view.y)*34/100,plant.foot.y-3) { return; }
    if grainAt(pixel,0x54adu) < 142 && opaque(plant,offset) {
        atomicMax(&visibility[u32(pixel.y)*view.x+u32(pixel.x)],1u);
    }
}
@compute @workgroup_size(8,8)
fn splat(@builtin(global_invocation_id) id: vec3u) {
    let plant = plantAt(id.z);
    let offset = vec2i(id.xy);
    if any(offset >= plant.size) { return; }
    let pixel = plant.foot + plant.origin + offset + vec2i(sway(plant,offset.y),0);
    if any(pixel < vec2i(0)) || any(pixel >= vec2i(view.xy)) { return; }
    if !opaque(plant,offset) { return; }
    atomicMax(&visibility[u32(pixel.y)*view.x+u32(pixel.x)], id.z+2u);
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
    let delta = lightToneDelta(light.mode,pixel.x,pixel.y,organ,ramp,rim)-glow*3
        + ((auraDim*(15-edge)) >> 3u) - ((rimLight*auraLift) >> 7u)
        + select(0,(pulse*72) >> 8u,emitting) - ((e*300) >> 8u);
    var step = m & 3u;
    if delta != 0 { step = u32(clamp(((i32(m) >> 16u)+3*delta+1023) >> 10u,0,3)); }
    let c = select(ramps[plant.tile*32u+ramp*4u+step],0xff040404u,(m & 4u) != 0u && delta >= 0);
    var ink = plantLight(c,pixel.x,pixel.y,organ,ramp,rim,grain);
    if rimLight != 0 { ink = mixInk(ink,plant.auraInk,(rimLight*176) >> 8u); }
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
    if key > 1u {
        color = plantInk(plantAt(key-2u),vec2i(id.xy));
    } else {
        if key == 1u { color = mixInk(color,0xff040404u,168); }
        if light.mode >= 2 { color = groundLight(color,i32(id.x),i32(id.y)); }
    }
    textureStore(resolved,vec2i(id.xy),unpack4x8unorm(color));
}
@compute @workgroup_size(64)
fn stampMarks(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= view.z { return; }
    let mark = marks[id.x];
    let index = mark.x & 0x7fffffffu;
    if index >= view.x * view.y { return; }
    if (mark.x >> 31u) != 0u && atomicLoad(&visibility[index]) > 1u { return; }
    textureStore(resolved,vec2i(i32(index%view.x),i32(index/view.x)),unpack4x8unorm(mark.y));
}
