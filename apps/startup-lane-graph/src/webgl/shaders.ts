/**
 * Custom GLSL ES 1.00 shaders for @cmp/startup-lane-graph (REQ-SLG-06).
 *
 * Compatible with WebGL1 and WebGL2 (macOS arm64 Metal ANGLE, headless Chrome).
 * Zero float-texture or post-processing extension dependencies.
 */

import * as THREE from 'three';

/**
 * 1) Cartographic Ocean & Observatory Floor Grid shader.
 * Renders a deep midnight obsidian sea (#070B14) with subtle polar coordinate
 * rings, cardinal radial bearings, and faint micro-grid fading into distance.
 */
export function createOceanFloorMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: false,
    depthWrite: true,
    uniforms: {
      uTime: { value: 0 },
      uBaseColor: { value: new THREE.Color('#070b14') },
      uGridColor: { value: new THREE.Color('#16314f') },
      uAccentColor: { value: new THREE.Color('#22d3ee') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uBaseColor;
      uniform vec3 uGridColor;
      uniform vec3 uAccentColor;
      varying vec3 vWorldPos;

      float gridLine(vec2 coord, float spacing, float width) {
        vec2 g = abs(fract(coord / spacing - 0.5) - 0.5) * spacing;
        float d = min(g.x, g.y);
        return 1.0 - smoothstep(0.0, width, d);
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float r = length(p);

        // Outer radial fade into deep midnight background
        float horizonFade = 1.0 - smoothstep(135.0, 290.0, r);

        // Major & minor cartographic coordinate grid
        float minorGrid = gridLine(p, 12.0, 0.14) * 0.22;
        float majorGrid = gridLine(p, 48.0, 0.28) * 0.42;

        // Concentric radar / latitude rings
        float ringDist = abs(fract(r / 36.0 + 0.5) - 0.5) * 36.0;
        float rings = (1.0 - smoothstep(0.0, 0.38, ringDist)) * 0.42;

        // Subtle archipelago containment ring (~138u)
        float outerRing = (1.0 - smoothstep(0.0, 0.9, abs(r - 138.0))) * 0.65;

        // Cardinal / octant bearing lines
        float angle = atan(p.y, p.x);
        float bearing = abs(sin(angle * 4.0));
        float bearingLine = (1.0 - smoothstep(0.0, 0.012, bearing)) * smoothstep(26.0, 42.0, r) * 0.22;

        // Gentle radar sweep arc
        float sweepAngle = mod(uTime * 0.14, 6.2831853) - 3.1415926;
        float angDiff = mod(angle - sweepAngle + 9.4247779, 6.2831853) - 3.1415926;
        float sweep = exp(-max(0.0, -angDiff) * 5.5) * step(angDiff, 0.0) * smoothstep(14.0, 32.0, r) * (1.0 - smoothstep(115.0, 148.0, r)) * 0.11;

        // Soft ambient center glow
        float coreGlow = exp(-r * r * 0.000085) * 0.16;

        vec3 col = uBaseColor;
        col += uGridColor * (minorGrid + majorGrid + rings + bearingLine) * horizonFade;
        col += uAccentColor * (outerRing * 0.45 + sweep + coreGlow * 0.38) * horizonFade;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * 2) Glowing Continent & Country cartographic territory plate shader.
 * Renders subtle hexagonal/lat-long texture, animated luminous rim glow, and
 * smooth continent/country tint with highlight & filter dimming controls.
 */
export function createTerritoryPlateMaterial(params: {
  color: string;
  accentColor: string;
  isCountry: boolean;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(params.color) },
      uAccentColor: { value: new THREE.Color(params.accentColor) },
      uOpacity: { value: params.isCountry ? 0.44 : 0.56 },
      uHighlight: { value: 0 },
      uIsCountry: { value: params.isCountry ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aBorder;
      varying float vBorder;
      varying vec3 vWorldPos;
      void main() {
        vBorder = aBorder;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uAccentColor;
      uniform float uOpacity;
      uniform float uHighlight;
      uniform float uIsCountry;
      varying float vBorder;
      varying vec3 vWorldPos;

      float hexPattern(vec2 p) {
        vec2 q = vec2(p.x * 1.1547005, p.y + p.x * 0.5773503);
        vec2 pi = floor(q);
        vec2 pf = fract(q);
        float v = mod(pi.x + pi.y, 3.0);
        float ca = step(1.0, v);
        float cb = step(2.0, v);
        vec2 ma = step(pf.xy, pf.yx);
        float e = dot(ma, 1.0 - pf.yx + ca * (pf.x + pf.y - 1.0) + cb * (pf.yx - 2.0 * pf.xy));
        return smoothstep(0.0, 0.085, e);
      }

      void main() {
        vec2 p = vWorldPos.xz;

        // Subtle cartographic hex grid scaled differently for continents vs countries
        float scale = mix(0.24, 0.55, uIsCountry);
        float hexEdge = 1.0 - hexPattern(p * scale);

        // Soft interior bathymetric falloff + luminous rim edge
        float edgeGlow = smoothstep(0.62, 1.0, vBorder);
        float crispRim = smoothstep(0.91, 1.0, vBorder);
        float pulse = 0.86 + 0.14 * sin(uTime * 1.6 + vWorldPos.x * 0.08 + vWorldPos.z * 0.06);

        // Subtle dark slate fill tinted by continent/country color so terrain reads solidly
        vec3 baseFill = mix(vec3(0.045, 0.078, 0.135), uColor * 0.28, mix(0.65, 0.85, uIsCountry));
        vec3 col = baseFill;
        col += uColor * hexEdge * mix(0.18, 0.14, uIsCountry);
        col += mix(uColor, uAccentColor, 0.6) * edgeGlow * (0.38 + uHighlight * 0.55) * pulse;
        col += uAccentColor * crispRim * (0.55 + uHighlight * 0.8);

        float alpha = uOpacity * (0.62 + edgeGlow * 0.35 + crispRim * 0.3 + uHighlight * 0.25);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
      }
    `,
  });
}

/**
 * 3) Luminous Coastline Perimeter Ribbon shader with travelling accent pulse.
 */
export function createCoastlineMaterial(params: {
  color: string;
  accentColor: string;
  phase: number;
  isCountry: boolean;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(params.color) },
      uAccentColor: { value: new THREE.Color(params.accentColor) },
      uPhase: { value: params.phase },
      uOpacity: { value: params.isCountry ? 0.55 : 0.82 },
      uHighlight: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uAccentColor;
      uniform float uPhase;
      uniform float uOpacity;
      uniform float uHighlight;
      varying vec2 vUv;

      void main() {
        // Cross-section falloff (brightest in middle of ribbon)
        float crossFalloff = max(0.0, 1.0 - abs(vUv.y * 2.0 - 1.0));
        crossFalloff = pow(crossFalloff, 1.5);

        // Travelling luminous pulse around the coastline
        float wave = sin((vUv.x * 6.2831853) - uTime * 0.65 + uPhase) * 0.5 + 0.5;
        float spark = pow(wave, 8.0);

        vec3 col = mix(uColor, uAccentColor, 0.45 + spark * 0.55 + uHighlight * 0.35);
        float alpha = crossFalloff * uOpacity * (0.58 + spark * 0.48 + uHighlight * 0.4);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

/**
 * 4) Instanced Bottleneck expanding shockwave ring shader.
 * Reads per-instance attributes: aPhase, aIntensity, aColor, aVisible.
 */
export function createBottleneckRingMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uGlobalOpacity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aIntensity;
      attribute vec3 aColor;
      attribute float aVisible;

      varying vec2 vUv;
      varying float vPhase;
      varying float vIntensity;
      varying vec3 vColor;
      varying float vVisible;

      void main() {
        vUv = uv;
        vPhase = aPhase;
        vIntensity = aIntensity;
        vColor = aColor;
        vVisible = aVisible;
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uGlobalOpacity;

      varying vec2 vUv;
      varying float vPhase;
      varying float vIntensity;
      varying vec3 vColor;
      varying float vVisible;

      void main() {
        if (vVisible < 0.05) discard;
        vec2 centered = (vUv - 0.5) * 2.0;
        float dist = length(centered);
        if (dist > 1.0) discard;

        // Speed scaled by bottleneck intensity
        float speed = mix(0.28, 0.68, vIntensity);
        float p1 = fract(uTime * speed + vPhase);
        float p2 = fract(uTime * speed + vPhase + 0.5);

        float ring1 = (1.0 - smoothstep(0.0, 0.14, abs(dist - p1))) * (1.0 - p1);
        float ring2 = (1.0 - smoothstep(0.0, 0.11, abs(dist - p2))) * (1.0 - p2);

        // Steady inner congestion glow disc
        float core = exp(-dist * dist * 5.2) * (0.28 + 0.16 * sin(uTime * 3.0 + vPhase * 6.28));

        float strength = (ring1 * 0.95 + ring2 * 0.65 + core) * mix(0.45, 1.15, vIntensity);
        vec3 col = vColor * (0.85 + ring1 * 0.65 + core * 0.45);
        float alpha = clamp(strength * vVisible * uGlobalOpacity, 0.0, 0.92);

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * 5) Instanced vertical Bottleneck Beacon spire shader.
 * Gives critical/high bottlenecks an unmistakable luminous amber/crimson aura above the map.
 */
export function createBottleneckBeaconPillarMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uGlobalOpacity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aIntensity;
      attribute vec3 aColor;
      attribute float aVisible;

      varying vec2 vUv;
      varying float vPhase;
      varying float vIntensity;
      varying vec3 vColor;
      varying float vVisible;

      void main() {
        vUv = uv;
        vPhase = aPhase;
        vIntensity = aIntensity;
        vColor = aColor;
        vVisible = aVisible;
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uGlobalOpacity;

      varying vec2 vUv;
      varying float vPhase;
      varying float vIntensity;
      varying vec3 vColor;
      varying float vVisible;

      void main() {
        if (vVisible < 0.05) discard;
        // Fade cleanly from base (vUv.y = 0) up to top (vUv.y = 1)
        float vertFade = pow(max(0.0001, 1.0 - vUv.y), 1.9);
        float scan = pow(max(0.0001, sin((vUv.y * 8.0) - uTime * 3.2 + vPhase * 6.283) * 0.5 + 0.5), 4.0);
        float baseHot = exp(-vUv.y * 5.0) * 0.55;

        float alpha = (vertFade * (0.28 + scan * 0.36) + baseHot) * mix(0.3, 0.9, vIntensity) * vVisible * uGlobalOpacity;
        vec3 col = vColor * (0.9 + baseHot * 0.8 + scan * 0.45);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.72));
      }
    `,
  });
}

/**
 * 6) Merged curved Bezier Road ribbon/tube shader with animated directional pulses.
 * Per-vertex attributes: aColor, aSpeed, aOpacity, aHighlight, aPhase.
 */
export function createRoadPulseMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uGlobalOpacity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSpeed;
      attribute float aOpacity;
      attribute float aHighlight;
      attribute float aPhase;

      varying vec2 vUv;
      varying vec3 vColor;
      varying float vSpeed;
      varying float vOpacity;
      varying float vHighlight;
      varying float vPhase;

      void main() {
        vUv = uv;
        vColor = aColor;
        vSpeed = aSpeed;
        vOpacity = aOpacity;
        vHighlight = aHighlight;
        vPhase = aPhase;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uGlobalOpacity;

      varying vec2 vUv;
      varying vec3 vColor;
      varying float vSpeed;
      varying float vOpacity;
      varying float vHighlight;
      varying float vPhase;

      void main() {
        float effOpacity = vOpacity * uGlobalOpacity;
        if (effOpacity < 0.02) discard;

        // Animated directional pulses gliding from start (u=0) -> end (u=1)
        float flow = fract(vUv.x * 3.0 - uTime * vSpeed + vPhase);
        float pulse = smoothstep(0.0, 0.65, flow) * (1.0 - smoothstep(0.65, 0.92, flow));
        pulse = pow(max(0.0001, pulse), 2.2);

        // Soft bright spine along road
        float endpointFade = smoothstep(0.0, 0.06, vUv.x) * (1.0 - smoothstep(0.94, 1.0, vUv.x));
        float baseLine = 0.28 + 0.35 * vHighlight;
        float energy = baseLine + pulse * (0.68 + vHighlight * 0.9);

        vec3 hotColor = mix(vColor, vec3(0.85, 0.98, 1.0), 0.32 + pulse * 0.45 + vHighlight * 0.22);
        vec3 col = hotColor * energy;
        float alpha = clamp((baseLine * 0.72 + pulse * 0.68) * (0.55 + endpointFade * 0.45) * effOpacity, 0.0, 0.98);

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * 7) GPU-animated cubic Bezier Traffic particle system shader.
 * Evaluates exact cubic Bezier curve directly in the vertex shader — zero CPU
 * updates per frame!
 */
export function createBezierTrafficParticlesMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uGlobalOpacity: { value: 1.0 },
      uPixelRatio: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aStart;
      attribute vec3 aControl1;
      attribute vec3 aControl2;
      attribute vec3 aEnd;
      attribute float aPhase;
      attribute float aSpeed;
      attribute float aSize;
      attribute vec3 aColor;
      attribute float aOpacity;

      uniform float uTime;
      uniform float uGlobalOpacity;
      uniform float uPixelRatio;

      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        float effOpacity = aOpacity * uGlobalOpacity;
        if (effOpacity < 0.02) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = 0.0;
          vAlpha = 0.0;
          vColor = aColor;
          return;
        }

        float t = fract(aPhase + uTime * aSpeed);
        float u = 1.0 - t;
        vec3 pos =
          u * u * u * aStart +
          3.0 * u * u * t * aControl1 +
          3.0 * u * t * t * aControl2 +
          t * t * t * aEnd;

        // Smooth fade in/out at road endpoints
        float endFade = smoothstep(0.0, 0.09, t) * (1.0 - smoothstep(0.91, 1.0, t));
        vAlpha = effOpacity * endFade;
        vColor = aColor;

        vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float dist = max(12.0, -mvPosition.z);
        gl_PointSize = clamp(aSize * uPixelRatio * (275.0 / dist), 1.6, 22.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        if (vAlpha < 0.01) discard;
        vec2 c = (gl_PointCoord - 0.5) * 2.0;
        float r2 = dot(c, c);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 5.2);
        float halo = pow(max(0.0001, 1.0 - r2), 2.0) * 0.65;
        vec3 col = mix(vColor, vec3(1.0), core * 0.65);
        gl_FragColor = vec4(col, clamp((core + halo) * vAlpha, 0.0, 1.0));
      }
    `,
  });
}

/**
 * 8) Elevated translucent 3D Frontier orbital lattice disc (Y = 18).
 */
export function createFrontierPlaneMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1.0 },
      uColorA: { value: new THREE.Color('#22d3ee') },
      uColorB: { value: new THREE.Color('#818cf8') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying vec3 vLocalPos;

      float hexEdge(vec2 p) {
        vec2 q = vec2(p.x * 1.1547005, p.y + p.x * 0.5773503);
        vec2 pi = floor(q);
        vec2 pf = fract(q);
        float v = mod(pi.x + pi.y, 3.0);
        float ca = step(1.0, v);
        float cb = step(2.0, v);
        vec2 ma = step(pf.xy, pf.yx);
        float e = dot(ma, 1.0 - pf.yx + ca * (pf.x + pf.y - 1.0) + cb * (pf.yx - 2.0 * pf.xy));
        return 1.0 - smoothstep(0.0, 0.06, e);
      }

      void main() {
        vec2 p = vLocalPos.xy;
        float r = length(p);
        if (r > 136.0) discard;

        // Stronger honeycomb lattice strongest toward orbital rim so Y=18 plane reads crisply above Y=0
        float lattice = hexEdge(p * 0.085);
        float rimZone = smoothstep(16.0, 118.0, r) * (1.0 - smoothstep(126.0, 136.0, r));
        float outerGlow = (1.0 - smoothstep(0.0, 2.8, abs(r - 131.5))) * 1.0;
        float midRing = (1.0 - smoothstep(0.0, 1.5, abs(r - 108.0))) * 0.48;
        float innerRing = (1.0 - smoothstep(0.0, 1.35, abs(r - 82.0))) * 0.54;

        // Subtle orbital color drift between cyan and violet
        float angle = atan(p.y, p.x);
        float hueMix = 0.5 + 0.5 * sin(angle * 2.0 + uTime * 0.25);
        vec3 tint = mix(uColorA, uColorB, hueMix);

        float alpha = (lattice * rimZone * 0.34 + rimZone * 0.065 + outerGlow * 0.88 + midRing * 0.46 + innerRing * 0.52) * uOpacity;
        vec3 col = tint * (1.08 + outerGlow * 0.95);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.88));
      }
    `,
  });
}

/**
 * 9) Crystalline faceted polyhedra shader for elevated Frontier nodes.
 * Uses instanced attributes: aColor, aTrlNorm, aPhase, aHighlight, aOpacity.
 */
export function createFrontierCrystalMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      uTime: { value: 0 },
      uGlobalOpacity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aTrlNorm;
      attribute float aPhase;
      attribute float aHighlight;
      attribute float aOpacity;

      uniform float uTime;

      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      varying vec3 vColor;
      varying float vTrlNorm;
      varying float vHighlight;
      varying float vOpacity;
      varying float vLocalY;

      mat3 toMat3(mat4 m) {
        return mat3(m[0].xyz, m[1].xyz, m[2].xyz);
      }

      mat3 rotY(float a) {
        float c = cos(a);
        float s = sin(a);
        return mat3(
           c, 0.0,  s,
          0.0, 1.0, 0.0,
          -s, 0.0,  c
        );
      }

      void main() {
        float spin = uTime * (0.35 + aTrlNorm * 0.25) + aPhase * 6.28318;
        mat3 rMat = rotY(spin);
        vec3 spunPos = rMat * position;
        vec3 spunNorm = rMat * normal;

        // Gentle orbital bobbing
        spunPos.y += sin(uTime * 1.4 + aPhase * 6.28318) * 0.32;

        vec4 worldPos = modelMatrix * instanceMatrix * vec4(spunPos, 1.0);
        mat3 normMat = toMat3(modelMatrix) * toMat3(instanceMatrix);
        vNormalWorld = normalize(normMat * spunNorm);
        vViewDir = normalize(cameraPosition - worldPos.xyz);

        vColor = aColor;
        vTrlNorm = aTrlNorm;
        vHighlight = aHighlight;
        vOpacity = aOpacity;
        vLocalY = spunPos.y;

        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uGlobalOpacity;

      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      varying vec3 vColor;
      varying float vTrlNorm;
      varying float vHighlight;
      varying float vOpacity;
      varying float vLocalY;

      void main() {
        float effOpacity = vOpacity * uGlobalOpacity;
        if (effOpacity < 0.04) discard;

        vec3 N = normalize(vNormalWorld);
        vec3 V = normalize(vViewDir);
        vec3 L1 = normalize(vec3(0.55, 0.8, 0.4));
        vec3 L2 = normalize(vec3(-0.6, 0.2, -0.7));

        float diff1 = max(dot(N, L1), 0.0);
        float diff2 = max(dot(N, L2), 0.0);
        float fresnel = pow(max(0.0001, 1.0 - max(dot(N, V), 0.0)), 2.1);

        // Internal crystalline scan shimmer scaled by TRL readiness
        float scan = pow(max(0.0001, sin(vLocalY * 3.8 - uTime * 2.2) * 0.5 + 0.5), 4.0) * (0.28 + vTrlNorm * 0.35);

        vec3 innerCol = vColor * (0.45 + diff1 * 0.55 + diff2 * 0.25 + scan);
        vec3 rimCol = mix(vColor, vec3(0.92, 0.99, 1.0), 0.65) * fresnel * (0.95 + vTrlNorm * 0.45 + vHighlight * 0.75);

        vec3 col = innerCol + rimCol + vColor * vHighlight * 0.42;
        float alpha = clamp((0.68 + fresnel * 0.32) * effOpacity, 0.0, 0.98);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * 10) Descending animated Frontier Bridge energy beam shader.
 * Pulses travel strictly downward from Frontier (vUv.x = 0) to City (vUv.x = 1).
 */
export function createFrontierBridgeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uGlobalOpacity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSpeed;
      attribute float aOpacity;
      attribute float aHighlight;
      attribute float aPhase;

      varying vec2 vUv;
      varying vec3 vColor;
      varying float vSpeed;
      varying float vOpacity;
      varying float vHighlight;
      varying float vPhase;

      void main() {
        vUv = uv;
        vColor = aColor;
        vSpeed = aSpeed;
        vOpacity = aOpacity;
        vHighlight = aHighlight;
        vPhase = aPhase;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uGlobalOpacity;

      varying vec2 vUv;
      varying vec3 vColor;
      varying float vSpeed;
      varying float vOpacity;
      varying float vHighlight;
      varying float vPhase;

      void main() {
        float effOpacity = vOpacity * uGlobalOpacity;
        if (effOpacity < 0.02) discard;

        // Descending energy dashes moving downward from Frontier (0) -> City (1)
        float flow = fract(vUv.x * 4.5 - uTime * vSpeed + vPhase);
        float dash = smoothstep(0.0, 0.16, flow) * (1.0 - smoothstep(0.16, 0.58, flow));

        // Stronger luminous tether so vertical 2.5D -> 3D bridge beams pop clearly
        float tether = 0.38 + 0.2 * (1.0 - sin(vUv.x * 3.14159));
        float intensity = tether + dash * (1.15 + vHighlight * 0.95) + vHighlight * 0.55;

        vec3 col = mix(vColor, vec3(0.9, 0.99, 1.0), dash * 0.52 + vHighlight * 0.28) * intensity;
        float alpha = clamp((tether * 0.82 + dash * 0.74 + vHighlight * 0.34) * effOpacity, 0.0, 0.98);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * 11) Animated selection / hover reticle ring shader.
 */
export function createReticleRingMaterial(colorHex: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float ang = atan(p.y, p.x);

        float outerRing = 1.0 - smoothstep(0.0, 0.075, abs(r - 0.88));
        float dashed = step(0.15, fract((ang + uTime * 1.1) / 1.5707963));
        float innerRing = (1.0 - smoothstep(0.0, 0.055, abs(r - 0.64))) * 0.72;

        float alpha = (outerRing * dashed + innerRing) * uOpacity;
        if (alpha < 0.02) discard;
        gl_FragColor = vec4(uColor * 1.2, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

/**
 * 12) Subtle starfield / atmospheric dust particles shader.
 */
export function createStarfieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aPhase;
      attribute vec3 aColor;

      uniform float uTime;
      uniform float uPixelRatio;

      varying vec3 vColor;
      varying float vTwinkle;

      void main() {
        vColor = aColor;
        vTwinkle = 0.55 + 0.45 * sin(uTime * 0.75 + aPhase * 6.28318);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = clamp(aSize * uPixelRatio * (340.0 / max(40.0, -mvPosition.z)), 1.0, 5.5);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vTwinkle;
      void main() {
        vec2 c = (gl_PointCoord - 0.5) * 2.0;
        float r2 = dot(c, c);
        if (r2 > 1.0) discard;
        float alpha = exp(-r2 * 4.0) * vTwinkle * 0.55;
        gl_FragColor = vec4(vColor, alpha);
      }
    `,
  });
}
