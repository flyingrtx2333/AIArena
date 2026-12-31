import * as T from '/three.module.min.js'
const { clamp } = T.MathUtils
// The central rider stays sharp. Only the moving verge and near asphalt get
// a longer shutter at speed. The HUD is composited separately by the browser.
export function shutter(renderer) {
  const depth = new T.DepthTexture(1, 1)
  const frame = new T.WebGLRenderTarget(1, 1, {
    samples: Math.min(2, renderer.capabilities.maxSamples),
    type: T.HalfFloatType,
    depthTexture: depth,
  })
  const screen = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  // Gather bright radiance in linear space. Two small targets keep the
  // diffusion pass independent of the number of lamps and contact sparks.
  const glow = [4, 8].map(
    () =>
      new T.WebGLRenderTarget(1, 1, {
        depthBuffer: false,
        type: T.HalfFloatType,
      }),
  )
  const vertexShader = `varying vec2 coord;
    void main(){ coord=uv; gl_Position=vec4(position.xy,0.,1.); }`
  const spread = new T.ShaderMaterial({
    uniforms: {
      source: { value: frame.texture },
      stepUV: { value: new T.Vector2() },
      threshold: { value: 0 },
    },
    vertexShader,
    depthWrite: false,
    depthTest: false,
    fragmentShader: `uniform sampler2D source;
      uniform vec2 stepUV;
      uniform float threshold;
      varying vec2 coord;
      void main(){
        vec3 c=vec3(0.);
        for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
          vec3 rgb = texture2D(source,coord+vec2(i,j)*stepUV).rgb;
          c+=max(vec3(0.),min(vec3(6.),rgb)-threshold);
        }
        gl_FragColor=vec4(c/9.,1.);
      }`,
  })
  // Integrate light through suspended dust in the far shadow cascade. The
  // affine transform maps view-space points straight into the sun's atlas.
  const air = new T.WebGLRenderTarget(1, 1, { depthBuffer: false, type: T.HalfFloatType })
  const haze = new T.ShaderMaterial({
    uniforms: {
      depths: { value: depth },
      shadowAtlas: { value: null },
      lightSpace: { value: new T.Matrix4() },
      projection: { value: new T.Matrix4() },
      toSun: { value: new T.Vector3() },
      color: { value: new T.Color() },
    },
    depthTest: false,
    depthWrite: false,
    vertexShader,
    fragmentShader: `
    #include <packing>
    varying vec2 coord;
    uniform mat4 lightSpace,projection;
    uniform sampler2D shadowAtlas,depths;
    uniform vec3 toSun,color;
    void main(){
      float d=texture2D(depths,coord).r*2.-1.;
      float z=projection[3][2]/(d+projection[2][2]);
      vec3 point=vec3((coord*2.-1.)/vec2(projection[0][0],projection[1][1]),-1.)*z;
      float dist=min(106.,length(point));
      vec3 ray=normalize(point);
      vec3 stepRay=(lightSpace*vec4(ray*dist/24.,0.)).xyz;
      float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
      vec3 tap=lightSpace[3].xyz+stepRay*jitter;
      float sum=0.;
      for(int i=0;i<24;i++){
        float lit=step(tap.z-.00008,unpackRGBAToDepth(texture2D(shadowAtlas,tap.xy)));
        sum+=lit;
        tap+=stepRay;
      }
      float mu=clamp(dot(ray,toSun),0.,1.);
      float phase=.15+.48*pow(mu,5.)+.56*pow(mu,19.);
      gl_FragColor=vec4(color*phase*dist*(sum/24.)*.00146,dist);
    }`,
  })
  const material = new T.ShaderMaterial({
    uniforms: {
      image: { value: frame.texture },
      strength: { value: 0 },
      glare: { value: glow[1].texture },
      airLight: { value: air.texture },
      sunDir: { value: new T.Vector3() },
      depths: { value: depth },
      projection: { value: new T.Matrix4() },
    },
    depthWrite: false,
    depthTest: false,
    vertexShader,
    fragmentShader: `uniform sampler2D image;
      uniform float strength;
      uniform sampler2D depths, glare, airLight;
      uniform vec3 sunDir;
      uniform mat4 projection;
      varying vec2 coord;
      vec3 viewPoint(vec2 p) {
        float d=texture2D(depths,p).r*2.-1.;
        float z=projection[3][2]/(d+projection[2][2]);
        return vec3((p*2.-1.)/vec2(projection[0][0],projection[1][1]),-1.)*z;
      }
      // Occlusion in a 22 cm neighbourhood. Reconstruct view-space distances
      // to avoid halos where a rider crosses the distant landscape.
      float contact(){
        vec3 center=viewPoint(coord);
        vec3 n=normalize(cross(dFdx(center),dFdy(center)));
        if(center.z< -46.) return 1.;
        vec2 scale=vec2(projection[0][0],projection[1][1])*.5/(-center.z);
        vec2 arm=vec2(1.,0.);
        float shade=0.;
        for(int i=0;i<12;i++){
          arm=mat2(-.737,.675,-.675,-.737)*arm;
          vec3 v=viewPoint(coord+scale*arm*(.014+float(i)*float(i)*.0028)*clamp(-center.z*.24,1.,4.))-center;
          float dist=max(length(v),.001);
          shade+=max(0.,dot(n,v)/dist-.085)*(1.-smoothstep(.03,.47*clamp(-center.z*.24,1.,4.),dist));
        }
        return 1.-min(.58,shade*.142)*smoothstep(-46.,-19.,center.z);
      }
      void main(){
        vec3 point=viewPoint(coord);
        vec2 d=coord-vec2(.5,.56);
        float sides=smoothstep(.217,.535,abs(d.x));
        float ground=1.-smoothstep(.04,.35,coord.y);
        float speed=strength*max(sides,ground*.52)*(1.-smoothstep(5.,46.,-point.z));
        // Opaque bikes write zero alpha into the HDR buffer. Their relative
        // motion is much smaller than the road's. Also reject them from
        // background taps to avoid streaks off a passing helmet or wheel.
        vec4 centre=texture2D(image,coord);
        vec3 col=centre.rgb;
        if(speed>.0001 && centre.a>.5){
          vec3 sum=col*2.;
          float weight=2.;
          for(int i=1;i<=8;i++){
            vec4 tap=texture2D(image,coord-d*speed*float(i));
            sum+=tap.rgb*tap.a;
            weight+=tap.a;
          }
          col=mix(col,sum/weight,centre.a);
        }
        col*=contact();
        vec4 dust=texture2D(airLight,coord);
        // Suppress low-resolution light leaking across the rider silhouette.
        col+=dust.rgb*min(1.,length(point)/max(.1,dust.a));

        // In-scattering increases along the sun vector. Use the rendered sky
        // and lit geometry as occluders instead of a static flare sprite.
        float facing=max(0.,dot(normalize(point),sunDir));
        vec3 bloom=texture2D(glare,coord).rgb;
        col+=.205*bloom;
        if(facing>.52 && sunDir.z<-.12){
          vec2 sun=vec2(.5)-.5*sunDir.xy*vec2(projection[0][0],projection[1][1])/sunDir.z;
          vec3 rays=vec3(0.);
          for(int i=1;i<=9;i++){
            vec2 p=mix(coord,sun,float(i)*.043);
            rays+=texture2D(glare,p).rgb;
          }
          col+=rays*.013*pow(facing,7.);
        }

        // A gentle toe, neutral mid-tones, and a long shoulder for chrome,
        // hot sky and glints on aggregate. Preserve hue in the mid-range.
        col*=1.13-.66*dot(d,d);
        col*=mix(vec3(.91,.984,1.09),vec3(1.),smoothstep(.01,.23,dot(col,vec3(.21,.72,.07))));
        vec3 film=col*(col*1.35+.093)/(col*(col*1.31+.60)+.15);
        float bright=max(col.r,max(col.g,col.b));
        vec3 hue=col*(bright*1.35+.093)/(bright*(bright*1.31+.60)+.15);
        col=mix(hue,film,.34+.66*smoothstep(.72,2.6,bright));
        col=mix(vec3(dot(col,vec3(.21,.72,.07))),col,1.045);
        gl_FragColor=vec4(col+.0016,1.);
        #include <colorspace_fragment>
      }`,
  })
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), material)
  screen.add(quad)
  return (scene, lens, speed, lamp, sun) => {
    material.uniforms.sunDir.value.copy(sun).transformDirection(lens.matrixWorldInverse)
    frame.setSize(renderer.domElement.width, renderer.domElement.height)
    material.uniforms.projection.value.copy(lens.projectionMatrix)
    material.uniforms.strength.value = clamp((speed - 18) / 60, 0, 1) * 0.0046
    renderer.setRenderTarget(frame)
    renderer.render(scene, lens)
    air.setSize(Math.ceil(frame.width / 4), Math.ceil(frame.height / 4))
    const fog = haze.uniforms
    fog.projection.value.copy(lens.projectionMatrix)
    fog.lightSpace.value.multiplyMatrices(lamp.shadow.matrix, lens.matrixWorld)
    fog.shadowAtlas.value = lamp.shadow.map.texture
    fog.toSun.value.copy(material.uniforms.sunDir.value)
    fog.color.value.copy(lamp.color).multiplyScalar(lamp.intensity / 6)
    quad.material = haze
    renderer.setRenderTarget(air)
    renderer.render(screen, camera)
    quad.material = spread
    for (let i = 0; i < 2; i++) {
      const target = glow[i]
      const divisor = i ? 8 : 4
      target.setSize(Math.ceil(frame.width / divisor), Math.ceil(frame.height / divisor))
      spread.uniforms.source.value = (i ? glow[0] : frame).texture
      spread.uniforms.threshold.value = i ? 0 : 0.68
      spread.uniforms.stepUV.value.set(0.6 / target.width, 0.6 / target.height)
      renderer.setRenderTarget(target)
      renderer.render(screen, camera)
    }
    quad.material = material
    renderer.setRenderTarget(null)
    renderer.render(screen, camera)
  }
}
