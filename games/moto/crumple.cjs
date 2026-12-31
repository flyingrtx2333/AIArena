// Local coordinates in metres. The race solver handles bulk translation;
// these bodies resolve the relative motion at the contact patch.
const R = require('../../tools/web/node_modules/@dimforge/rapier3d-deterministic-compat')
const V = (x, y, z) => ({ x, y, z })
const HZ = 180
const bike = { size: [3, 3, 7], min: [-0.32, 0.16, -1.04], max: [0.32, 1.11, 1.01], mass: 112 }
const car = (model) => ({
  size: [7, 4, 12],
  min: [-0.96, 0.15, -2.35],
  max: [0.96, [1.44, 1.78, 1.81][model], 2.35],
  mass: [785, 945, 1035][model],
})
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
function shell(world, grid, auto) {
  const { min, max, size, mass } = grid
  const centre = max.map((v, i) => (v + min[i]) * 0.5)
  const extent = max.map((v, i) => (v - min[i]) * 0.5)
  const mat = R.SoftBodyMaterial.uniform(24, 0.85)
  Object.assign(mat, {
    youngModulus: auto ? 1.68e6 : 1.25e6,
    poissonRatio: 0.28,
    elasticDampingRatio: 0.39,
    plasticYield: auto ? 0.041 : 0.055,
    plasticCreep: 95,
    plasticMax: 0.89,
    deformationDamping: 7,
  })
  const body = world.createSoftBody(
    R.SoftBodyDesc.cuboid(V(...centre), V(...extent), ...size)
      .setSolver(R.SoftBodySolver.Fem)
      .setCellModel(R.SoftBodyCellModel.Corotational)
      .setShapeMatching(false)
      .setMaterial(mat)
      .setMass(mass)
      .setParticleRadius(0.012)
      .setSelfContacts(false)
      .setLinearDamping(11),
  )
  const p = body.particlePositions()
  // Chassis rails / engine cradle anchor the cage. Both overhangs, side
  // panels and the roof remain elastic; the entire volume transfers strain.
  for (let i = 0; i < p.length; i += 3) {
    const [x, y, z] = p.subarray(i, i + 3)
    if (
      auto
        ? Math.abs(x) < 0.5 && Math.abs(z) < 1.34 && y < 0.75
        : Math.abs(x) < 0.1 && Math.abs(z) < 0.45 && y < 0.8
    )
      body.setParticlePinned(i / 3, true)
  }
  return body
}

// A reduced-mass contactor arrives along the measured contact normal. It is
// free to rebound or spin off the yielding surface. Read back the actual
// change in normal momentum instead of assuming a fixed restitution.
function strike(world, body, hit, auto) {
  const { x, y, z, nx, ny, nz, speed } = hit
  const radius = auto ? 0.319 : 0.211
  const mass = auto ? 192 : hit.ground ? 36 : 58
  const incoming = Math.max(0.01, Math.min(auto ? 43 : 23, speed * (auto ? 0.78 : 0.84)))
  // Follow the current surface even after previous permanent deformation.
  const p = body.particlePositions()
  let support = -Infinity
  for (let i = 0; i < p.length; i += 3) {
    const dx = p[i] - x,
      dy = p[i + 1] - y,
      dz = p[i + 2] - z
    const along = dx * nx + dy * ny + dz * nz
    const r2 = Math.max(0, dx * dx + dy * dy + dz * dz - along * along)
    support = Math.max(support, along - r2 / (2 * radius))
  }
  const start = radius + 0.015 + clamp(support, auto ? -0.48 : -0.23, 0.95)
  const ram = world.createRigidBody(
    R.RigidBodyDesc.dynamic()
      .setTranslation(x + nx * start, y + ny * start, z + nz * start)
      .setLinvel(-nx * incoming, -ny * incoming, -nz * incoming)
      .setCcdEnabled(true),
  )
  world.createCollider(
    R.ColliderDesc.ball(radius)
      .setMass(mass)
      .setFriction(0.52)
      .setRestitution(0.04)
      .setCollisionGroups(0x00020001),
    ram,
  )
  return { ram, incoming, hit, start }
}

// Sparse millimetre deltas relative to the reference lattice. Every key
// is independent, so random access does not require replaying prior damage.
function sample(rest, body) {
  const p = body.particlePositions()
  const out = Buffer.allocUnsafe((p.length / 3) * 8)
  let off = 0
  for (let i = 0; i < p.length; i += 3) {
    const dx = Math.round((p[i] - rest[i]) * 1000)
    const dy = Math.round((p[i + 1] - rest[i + 1]) * 1000)
    const dz = Math.round((p[i + 2] - rest[i + 2]) * 1000)
    if (!Number.isFinite(dx + dy + dz) || Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) > 3000)
      throw Error('Unstable vehicle deformation')
    if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) < 2) continue
    out.writeUInt16LE(i / 3, off)
    out.writeInt16LE(dx, off + 2)
    out.writeInt16LE(dy, off + 4)
    out.writeInt16LE(dz, off + 6)
    off += 8
  }
  return out.toString('base64', 0, off)
}
function solveShell({ model, hits }) {
  const auto = model !== undefined
  const grid = auto ? car(model) : bike
  const world = new R.World(V(0, 0, 0))
  world.timestep = 1 / HZ
  world.numSolverIterations = 2
  const keys = [],
    contacts = [],
    nose = []
  try {
    const body = shell(world, grid, auto)
    const rest = body.particlePositions()
    const active = []
    let last = -Infinity
    function record(t) {
      const at = Math.round(t * 100000) / 100000
      const data = sample(rest, body)
      if (keys.at(-1)?.[0] === at) {
        keys.pop()
        nose.pop()
      }
      keys.push([at, data])
      if (auto) {
        // The second row is level with the bumper beam. Preserve the transverse
        // crush profile for later sweeps and the articulated rider simulation.
        const p = body.particlePositions()
        const [nx, ny, nz] = grid.size
        nose.push([
          at,
          ...Array.from({ length: nx }, (_, i) => {
            const z = ((i * ny + 2) * nz - 1) * 3 + 2
            return clamp(Math.round((p[z] - rest[z]) * 1000) * 0.001, -0.64, 0.08)
          }),
        ])
      }
    }
    for (const [n, hit] of hits.entries()) {
      // Idle time is skipped only when the impulse response has settled.
      if (hit.t > last + 0.25)
        for (let i = 0; i < body.numParticles(); i++) body.setParticleVelocity(i, V(0, 0, 0))
      record(hit.t)
      const impact = strike(world, body, hit, auto)
      active.push(impact)
      contacts.push({ rebound: 0, compression: 0 })
      impact.response = contacts.at(-1)
      const next = hits[n + 1]?.t ?? Infinity
      const steps = Math.min(42, Math.round(next * HZ) - Math.round(hit.t * HZ))
      for (let step = 1; step <= steps; step++) {
        world.step()
        const t = hit.t + step / HZ
        for (let j = active.length - 1; j >= 0; j--) {
          const { ram, incoming, hit: h, response, start } = active[j]
          const v = ram.linvel(),
            pos = ram.translation()
          const vn = v.x * h.nx + v.y * h.ny + v.z * h.nz
          const depth = (h.x - pos.x) * h.nx + (h.y - pos.y) * h.ny + (h.z - pos.z) * h.nz + start - 0.015
          response.compression = Math.max(response.compression, Math.round(depth * 1000))
          response.rebound = Math.max(response.rebound, Math.round((1000 * vn) / incoming) / 1000)
          if (t - h.t >= 0.1 || (vn >= 0 && depth < -0.02)) {
            world.removeRigidBody(ram)
            active.splice(j, 1)
          }
        }
        if ([1, 3, 6, 10, 16, 25, 42].includes(step)) record(Math.min(t, next))
      }
      last = hit.t
    }
    return {
      size: grid.size,
      min: grid.min,
      max: grid.max,
      keys,
      contacts,
      cells: body.numCells(),
      nose: auto ? nose : undefined,
    }
  } finally {
    world.free()
  }
}
module.exports = { solveShell }
