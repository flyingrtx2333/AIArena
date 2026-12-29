// An instance belongs to a seat. Repeated models share their texture, not their motion.
// All times here are relative to the player's running clock, in milliseconds.
function makePilot(key, index) {
  const id = cast.findIndex(c => c.key === key)
  const meta = cast[id]
  const uniforms = binding(meta, id)
  uniforms.camera = [270, 318 + (meta.lift || 0), meta.zoom || 1, index % 2 ? -1 : 1]
  let motion = createMotion(key)
  let cue, last, attention = 0, impacts
  const data = new Float32Array(fields.reduce((n,[,t])=>n+(t==='mat3'?12:4),0))
  return {
    noBack: !!meta.noBack,
    begin(state, names, start, duration, replay) {
      if (!cue || !duration || state.turn !== cue.turn + 1) {
        motion = createMotion(key)
        last = undefined
      }
      impacts = new Map()
      const action = duration ? {duration,start,replay,destructionTimes:impacts} : null
      cue = tankCue(state,state.seats[index],action ? start : null,action,names)
      // The cannon owns recoil. A routine shot is not a body lunge. Keep
      // impact timing, eye contact, dialogue and actual combat reactions.
      cue.fire = false
      if (cue.effect === 'attack') cue.effect = ''
    },
    // Non-tank views supply the visible reaction and line only. Leave the
    // motion integrator running when an expression or speaker changes.
    act(mood, text, turn, start, budget, flipped, heard = '', sight = [], addressed = false) {
      uniforms.camera[3] = flipped ? -1 : 1
      const effect = ['attack','clear','hit','block'].includes(mood) ? mood : ''
      const outcome = mood === 'win' || mood === 'loss' ? mood : ''
      // A hit can interrupt a line in the same turn. Keep the mouth and the
      // listener on the original phrase while the impact starts immediately.
      const continuing = cue?.turn === turn
      const speechStart = continuing && text && cue.line.text === text ? cue.speechStart : start
      const replyStart = continuing && heard && cue.reply.text === heard ? cue.replyStart : start
      cue = {
        start, turn, effect, outcome, impact:0, rate:1, power:1,
        danger:mood === 'danger', reaction:mood === 'block' ? 'wink' : '',
        line:dialogue(text, budget), speechStart,
        reply:dialogue(heard, budget), replyStart, addressed,
        sight:sight.length === 2 ? sight : undefined,
      }
    },
    hit(seat, now) { impacts.set(seat, now) },
    sample(now, thinking) {
      const dt = Math.min(.1, Math.max(0, (now - (last ?? now)) / 1000))
      last = now
      attention += (Number(thinking) - attention) * (1 - Math.exp(-10 * dt))
      motion.advance(dt)
      const pose = perform(cue, now, attention, id, index, meta.energy, motion)
      if (uniforms.accessory) {
        uniforms.accessory[2] = .116 * pose.eye[3] - .084 * pose.mood[1] + .076 * pose.nuance[0] - .07 * pose.mood[2]
      }
      let i = 0
      for (const [name,type] of fields) {
        const a = pose[name] || uniforms[name]
        if (a) {
          if (type === 'mat3') {
            for (let col=0; col<3; col++) {
              const j = col*3
              data[i++]=a[j]; data[i++]=a[j+1]; data[i++]=a[j+2]; data[i++]=0
            }
            continue
          }
          data.set(a,i)
        }
        i+=4
      }
      return data
    }
  }
}
