import * as T from '/three.module.min.js'
import { paint, seeded } from './textures.js'

// Additional neighbourhood materials. One shared sheet for glass curtain walls,
// brick lofts, a recessed loading dock and the stone arcade of a hotel lobby.
export function cityMaterials() {
  const rand = seeded(4371)
  return paint(1536, 1536, (c) => {
    const rect = (x, y, w, h, color) => {
      c.fillStyle = color
      c.fillRect(x, y, w, h)
    }
    function pane(x, y, width, height, lit, color) {
      const lamp = color || (rand() < 0.58 ? '#ffcb83' : '#bee5ff')
      const glass = c.createLinearGradient(0, y, 0, y + height)
      glass.addColorStop(0, lit ? '#392f30' : '#192439')
      glass.addColorStop(0.16, lit ? lamp : '#2c4356')
      glass.addColorStop(0.74, lit ? '#6b5450' : '#101827')
      glass.addColorStop(1, '#0a101d')
      rect(x - 2, y - 3, width + 5, height + 7, '#090f19')
      rect(x, y, width, height, glass)
      if (lit) {
        rect(x + 6, y + 8, width - 12, 3, '#fffde3')
        const shade = rand() * height * 0.75
        for (let i = 0; i < shade; i += 3) rect(x, y + i, width, 2, '#182038aa')
        const sill = height * (0.64 + rand() * 0.22)
        rect(x + rand() * width * 0.4, y + sill, width * 0.6, height - sill, '#111829ba')
      }
      rect(x + width * 0.49, y, 3, height, '#111826')
      rect(x + 1, y, 2, height, '#93bdd455')
    }
    rect(0, 0, 768, 768, '#1b2938')
    for (let y = 0; y < 8; y++) {
      const active = rand() < 0.38
      for (let x = 0; x < 12; x++) {
        pane(15 + x * 62, 17 + y * 92, 57, 72, rand() < (active ? 0.58 : 0.064), '#addded')
        rect(12 + x * 62, 12 + y * 92, 2, 92, '#5b7281')
      }
      rect(10, 95 + y * 92, 748, 2, '#637680')
    }
    rect(768, 0, 768, 768, '#35282b')
    for (let i = 0; i < 96; i++)
      for (let j = 0; j < 32; j++) {
        const n = Math.floor(rand() * 28)
        rect(768 + 24 * j + (i % 2) * 12, i * 8, 23, 7, 'rgb(' + [65 + n, 44 + n, 37 + n] + ')')
      }
    for (let i = 0; i < 5; i++)
      for (let j = 0; j < 6; j++) {
        const x = 801 + j * 123,
          y = 36 + i * 147
        rect(x - 5, y - 7, 98, 121, '#221e23')
        pane(x, y, 88, 104, rand() < 0.42, '#ffd39c')
        rect(x, y + 28, 88, 4, '#141c28')
        rect(x - 9, y + 108, 106, 6, '#958276')
      }

    rect(0, 768, 1536, 768, '#252d39')
    for (let k = 0; k < 2; k++) {
      rect(32 + k * 369, 950, 337, 550, '#090f15')
      for (let y = 981; y < 1498; y += 11) {
        const n = Math.floor(rand() * 8)
        rect(40 + k * 369, y, 321, 9, 'rgb(' + [32 + n, 43 + n, 55 + n] + ')')
        rect(40 + k * 369, y, 321, 2, '#627380')
      }
      rect(40 + k * 369, 1275, 321, 11, '#b75d36')
      for (let x = 64; x < 342; x += 55) rect(x + k * 369, 1132, 44, 42, '#091521')
      rect(100 + k * 369, 925, 203, 9, '#e5faff')
    }
    for (let i = 0; i < 6; i++) {
      const x = 789 + i * 122
      pane(x, 879, 108, 580, true, i % 3 ? '#c1c5be' : '#ffdb90')
      rect(x + 47, 879, 9, 580, '#c3a169')
      rect(x, 1155, 108, 8, '#30303a')
      rect(x + 45, 1215, 13, 87, '#a78a6c')
    }
  })
}

const names = [
  ['LUNA', '#ff6475'],
  ['HOTEL', '#ffcb7a'],
  ['NORTE', '#85e4ff'],
  ['METRO', '#55cebc'],
  ['CINE', '#ff5631'],
  ['CAFÉ', '#ffcf8c'],
  ['AUTO', '#7db5ff'],
  ['P', '#5bbdff'],
  ['SOL', '#ff9950'],
  ['PLAZA', '#e1c9ff'],
  ['RADIO', '#fb708e'],
  ['MOTOR', '#ebf1ff'],
]

// Both sides of each projecting sign read forwards. Batch all lettering and
// trim into a single draw, including the reflected view on the wet road.
export function shopSigns(group) {
  const vertices = [],
    uvs = []
  function add(place, x, y, z, width, height, id) {
    for (const face of [-1, 1]) {
      for (const [u, v] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
        [1, 1],
        [0, 1],
      ]) {
        const p = place(x, y + (v - 0.5) * height, z + face * 0.126)
        p.pos.x += face * (0.5 - u) * width * Math.cos(p.yaw)
        p.pos.z += face * (0.5 - u) * width * Math.sin(p.yaw)
        vertices.push(...p.pos.toArray())
        uvs.push(((id % 6) + 0.02 + u * 0.96) / 6, (1 - Math.floor(id / 6) + 0.01 + v * 0.98) / 2)
      }
    }
  }
  function build() {
    const map = paint(960, 1280, (c) => {
      names.forEach(([word, neon], id) => {
        c.save()
        c.translate((id % 6) * 160, Math.floor(id / 6) * 640)
        c.fillStyle = '#0c1421'
        c.fillRect(0, 0, 160, 640)
        c.strokeStyle = c.shadowColor = c.fillStyle = neon
        c.lineWidth = 4
        c.shadowBlur = 14
        c.strokeRect(13, 14, 134, 612)
        c.textAlign = 'center'
        c.textBaseline = 'middle'
        c.font = 'bold 100px sans-serif'
        for (let i = 0; i < word.length; i++)
          c.fillText(word[i], 80, 321 + (i - (word.length - 1) * 0.5) * 112)
        c.restore()
      })
    })
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
    geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2))
    const material = new T.MeshBasicMaterial({ map, color: new T.Color(2.3, 2.3, 2.3) })
    group.add(new T.Mesh(geo, material))
  }
  return { add, build }
}
