struct Plant {
    foot: vec2i, tile: u32, seed: u32,
    growth: f32, bend: f32, reach: f32, alpha: f32,
    glow: f32, pad: f32, extent: vec2i,
}
@group(0) @binding(0) var<uniform> view: vec4u;
@group(0) @binding(1) var<storage, read> plates: array<u32>;
@group(0) @binding(2) var<storage, read> ramps: array<u32>;
@group(0) @binding(3) var<storage, read> plants: array<Plant>;
@group(0) @binding(4) var<storage, read_write> visibility: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read> ground: array<u32>;
@group(0) @binding(6) var<storage, read> noise: array<u32>;
@group(0) @binding(7) var<storage, read> marks: array<vec2u>;
@group(0) @binding(8) var resolved: texture_storage_2d<rgba8unorm, write>;

fn grainAt(q: vec2i, seed: u32) -> f32 {
    let p = vec2u(q) + vec2u(seed, seed >> 8u);
    return (f32(noise[(p.x & 63u) + (p.y & 63u)*64u]) + 0.5) / 256.;
}
fn sway(p: Plant, y: i32) -> i32 {
    let h = clamp(-f32(y) / max(1., p.reach * p.growth), 0., 1.25);
    return i32(floor(p.bend * h * sqrt(h) + 0.5));
}
fn texelAt(local: vec2i, growth: f32) -> vec2i {
    return vec2i(80, 188) + vec2i(floor(vec2f(local) / growth + 0.5));
}
fn materialAt(p: Plant, q: vec2i) -> u32 {
    if any(q < vec2i(0)) || any(q >= vec2i(160,192)) { return 0u; }
    return plates[30720u*p.tile + u32(q.y)*160u + u32(q.x)];
}
@compute @workgroup_size(8,8)
fn splat(@builtin(global_invocation_id) id: vec3u) {
    let plant = plants[id.z];
    if plant.growth <= 0. || plant.alpha <= 0. { return; }
    let local = vec2i(id.xy) - plant.extent;
    let pixel = plant.foot + local + vec2i(sway(plant,local.y),0);
    if any(pixel < vec2i(0)) || any(pixel >= vec2i(view.xy)) { return; }
    let q = texelAt(local,plant.growth);
    if materialAt(plant,q) == 0u || grainAt(q,plant.seed) >= plant.alpha { return; }
    atomicMax(&visibility[u32(pixel.y)*view.x+u32(pixel.x)], id.z+1u);
}
fn plantInk(plant: Plant, pixel: vec2i) -> u32 {
    var local = pixel - plant.foot;
    local.x -= sway(plant,local.y);
    let q = texelAt(local,plant.growth);
    let m = materialAt(plant,q);
    let grain = grainAt(q,plant.seed);
    if grain < plant.glow*0.38 { return 0xff7ae4ffu; }
    let organ = (m >> 12u) & 15u;
    let ramp = (m >> 8u) & 7u;
    let angle = f32((m >> 16u) & 255u) * (6.2831853 / 255.);
    let perp = vec2f(-sin(angle), cos(angle));
    let sun = dot(perp,vec2f(-0.6,-0.8));
    var tone = f32(m & 255u)/255. - 0.072*sun + 0.05*(f32(q.y)/192. - 0.5);
    if organ == 2u && tone > 0.84 { return 0xff040404u; }
    if organ == 1u { tone *= 0.62; }
    else if tone < 0.65 { tone *= 0.8; }
    tone -= f32(m >> 24u)/255.*0.42;
    var threshold = grain;
    if organ <= 3u {
        threshold = 0.5 + 0.46*sin(dot(vec2f(q),perp)*2.37 + f32(plant.seed & 7u));
    }
    let shade = clamp(tone,0.,1.) * 3.;
    let step = u32(shade) + select(0u,1u,fract(shade)>threshold);
    return ramps[plant.tile*32u + ramp*4u + step];
}
@compute @workgroup_size(8,8)
fn resolve(@builtin(global_invocation_id) id: vec3u) {
    if any(id.xy >= view.xy) { return; }
    let index = id.y*view.x + id.x;
    let key = atomicLoad(&visibility[index]);
    var color = ground[index];
    if key != 0u { color = plantInk(plants[key-1u],vec2i(id.xy)); }
    textureStore(resolved,vec2i(id.xy),unpack4x8unorm(color));
}
@compute @workgroup_size(64)
fn stampMarks(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= view.z { return; }
    let mark = marks[id.x];
    let index = mark.x & 0x7fffffffu;
    if index >= view.x * view.y { return; }
    if (mark.x >> 31u) != 0u && atomicLoad(&visibility[index]) != 0u { return; }
    textureStore(resolved,vec2i(i32(index%view.x),i32(index/view.x)),unpack4x8unorm(mark.y));
}
