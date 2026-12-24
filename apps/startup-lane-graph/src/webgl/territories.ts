/**
 * Builds cartographic ocean floor, ambient observatory starfield, Continent
 * landmass layered plates + luminous coastline borders, and nested Country
 * sub-region plates on Y = 0 (REQ-SLG-06).
 */

import * as THREE from 'three';
import type { AtlasLayout, GraphNode, PolygonRegion } from '../shared/types.js';
import type { SceneFilterState } from '../shared/webgl-contract.js';
import {
  createCoastlineRibbonGeometry,
  createSeededRng,
  createTerritoryPlateGeometry,
  createTerritorySkirtGeometry,
} from './geometry-utils.js';
import {
  createCoastlineMaterial,
  createOceanFloorMaterial,
  createStarfieldMaterial,
  createTerritoryPlateMaterial,
} from './shaders.js';

interface TerritoryEntry {
  region: PolygonRegion;
  plateMat: THREE.ShaderMaterial;
  coastMat: THREE.ShaderMaterial;
  skirtMat: THREE.MeshBasicMaterial | null;
  group: THREE.Group;
}

export class TerritoriesLayer {
  public readonly root = new THREE.Group();
  private readonly oceanMat: THREE.ShaderMaterial;
  private readonly starMat: THREE.ShaderMaterial;
  private readonly dynamicGroup = new THREE.Group();
  private continentEntries: TerritoryEntry[] = [];
  private countryEntries: TerritoryEntry[] = [];
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly dynamicDisposables: Array<{ dispose: () => void }> = [];

  constructor(pixelRatio: number) {
    this.root.name = 'territories-layer';
    this.dynamicGroup.name = 'territory-plates';

    // Deep midnight observatory ocean floor
    const oceanGeo = new THREE.PlaneGeometry(760, 760, 1, 1);
    oceanGeo.rotateX(-Math.PI / 2);
    this.oceanMat = createOceanFloorMaterial();
    const oceanMesh = new THREE.Mesh(oceanGeo, this.oceanMat);
    oceanMesh.position.y = -0.55;
    oceanMesh.name = 'ocean-floor';
    this.root.add(oceanMesh);
    this.disposables.push(oceanGeo, this.oceanMat);

    // Subtle ambient starfield / observatory dust shell
    const starGeo = this.buildStarfieldGeometry(950, 2026);
    this.starMat = createStarfieldMaterial();
    this.starMat.uniforms.uPixelRatio.value = pixelRatio;
    const stars = new THREE.Points(starGeo, this.starMat);
    stars.name = 'ambient-starfield';
    this.root.add(stars);
    this.disposables.push(starGeo, this.starMat);

    this.root.add(this.dynamicGroup);
  }

  private buildStarfieldGeometry(count: number, seed: number): THREE.BufferGeometry {
    const rng = createSeededRng(seed);
    const positions = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const colors = new Float32Array(count * 3);
    const palette = [
      new THREE.Color('#93c5fd'),
      new THREE.Color('#67e8f9'),
      new THREE.Color('#c4b5fd'),
      new THREE.Color('#e2e8f0'),
    ];

    for (let i = 0; i < count; i++) {
      const theta = rng() * Math.PI * 2;
      const radius = 120 + rng() * 340;
      const y = -28 + rng() * 195;
      positions[i * 3] = Math.cos(theta) * radius;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(theta) * radius;
      sizes[i] = 1.1 + rng() * 2.4;
      phases[i] = rng();
      const c = palette[Math.floor(rng() * palette.length)];
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    return geo;
  }

  public setPixelRatio(pixelRatio: number): void {
    this.starMat.uniforms.uPixelRatio.value = pixelRatio;
  }

  public setData(layout: AtlasLayout): void {
    this.clearDynamic();

    // Continent landmass extruded plates + coastlines
    layout.continentPolygons.forEach((region, idx) => {
      const group = new THREE.Group();
      group.name = `continent-plate-${region.nodeId}`;

      const plateGeo = createTerritoryPlateGeometry(region.center, region.vertices, 0.06, 3);
      const plateMat = createTerritoryPlateMaterial({
        color: region.color,
        accentColor: region.accentColor,
        isCountry: false,
      });
      const plateMesh = new THREE.Mesh(plateGeo, plateMat);
      plateMesh.renderOrder = 1;
      group.add(plateMesh);

      const skirtGeo = createTerritorySkirtGeometry(region.vertices, -0.5, 0.06);
      const skirtMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(region.color).multiplyScalar(0.24),
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
      });
      const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
      group.add(skirtMesh);

      const coastGeo = createCoastlineRibbonGeometry(
        region.center,
        region.vertices,
        0.11,
        0.48
      );
      const coastMat = createCoastlineMaterial({
        color: region.color,
        accentColor: region.accentColor,
        phase: idx * 0.85,
        isCountry: false,
      });
      const coastMesh = new THREE.Mesh(coastGeo, coastMat);
      coastMesh.renderOrder = 2;
      group.add(coastMesh);

      this.dynamicGroup.add(group);
      this.dynamicDisposables.push(plateGeo, plateMat, skirtGeo, skirtMat, coastGeo, coastMat);
      this.continentEntries.push({ region, plateMat, coastMat, skirtMat, group });
    });

    // Country nested sub-region plates
    layout.countryPolygons.forEach((region, idx) => {
      const group = new THREE.Group();
      group.name = `country-plate-${region.nodeId}`;

      const plateGeo = createTerritoryPlateGeometry(region.center, region.vertices, 0.22, 2);
      const plateMat = createTerritoryPlateMaterial({
        color: region.color,
        accentColor: region.accentColor,
        isCountry: true,
      });
      const plateMesh = new THREE.Mesh(plateGeo, plateMat);
      plateMesh.renderOrder = 3;
      group.add(plateMesh);

      const coastGeo = createCoastlineRibbonGeometry(
        region.center,
        region.vertices,
        0.26,
        0.22
      );
      const coastMat = createCoastlineMaterial({
        color: region.color,
        accentColor: region.accentColor,
        phase: idx * 0.42,
        isCountry: true,
      });
      const coastMesh = new THREE.Mesh(coastGeo, coastMat);
      coastMesh.renderOrder = 4;
      group.add(coastMesh);

      this.dynamicGroup.add(group);
      this.dynamicDisposables.push(plateGeo, plateMat, coastGeo, coastMat);
      this.countryEntries.push({ region, plateMat, coastMat, skirtMat: null, group });
    });
  }

  public applyVisualState(
    filter: SceneFilterState,
    selectedNode: GraphNode | null,
    hoveredNodeId: string | null,
    highlightedPathSet: ReadonlySet<string>
  ): void {
    const hasContinentFilter = filter.continentIds.length > 0;
    const continentFilterSet = new Set(filter.continentIds);
    const hasPathHighlight = highlightedPathSet.size > 0;

    for (const entry of this.continentEntries) {
      entry.group.visible = filter.layers.continents;
      if (!filter.layers.continents) continue;

      const isSelectedContinent =
        selectedNode?.id === entry.region.nodeId ||
        selectedNode?.continentId === entry.region.continentId;
      const isHovered = hoveredNodeId === entry.region.nodeId;
      const matchesFilter =
        !hasContinentFilter || continentFilterSet.has(entry.region.continentId);
      const dim = !matchesFilter || (hasPathHighlight && !highlightedPathSet.has(entry.region.nodeId) && !isSelectedContinent);

      entry.plateMat.uniforms.uOpacity.value = dim ? 0.16 : isSelectedContinent ? 0.72 : 0.56;
      entry.plateMat.uniforms.uHighlight.value =
        isSelectedContinent || isHovered ? 0.95 : matchesFilter && hasContinentFilter ? 0.55 : 0;
      entry.coastMat.uniforms.uOpacity.value = dim ? 0.2 : isSelectedContinent || isHovered ? 1.0 : 0.84;
      entry.coastMat.uniforms.uHighlight.value = isSelectedContinent || isHovered ? 1.0 : 0;
      if (entry.skirtMat) {
        entry.skirtMat.opacity = dim ? 0.18 : 0.72;
      }
    }

    for (const entry of this.countryEntries) {
      entry.group.visible = filter.layers.countries;
      if (!filter.layers.countries) continue;

      const isSelectedCountry =
        selectedNode?.id === entry.region.nodeId ||
        selectedNode?.countryId === entry.region.nodeId;
      const isHovered = hoveredNodeId === entry.region.nodeId;
      const matchesFilter =
        !hasContinentFilter || continentFilterSet.has(entry.region.continentId);
      const dim = !matchesFilter || (hasPathHighlight && !highlightedPathSet.has(entry.region.nodeId) && !isSelectedCountry);

      entry.plateMat.uniforms.uOpacity.value = dim ? 0.1 : isSelectedCountry ? 0.62 : 0.4;
      entry.plateMat.uniforms.uHighlight.value = isSelectedCountry || isHovered ? 1.0 : 0;
      entry.coastMat.uniforms.uOpacity.value = dim ? 0.12 : isSelectedCountry || isHovered ? 0.95 : 0.54;
      entry.coastMat.uniforms.uHighlight.value = isSelectedCountry || isHovered ? 1.0 : 0;
    }
  }

  public update(timeSec: number): void {
    this.oceanMat.uniforms.uTime.value = timeSec;
    this.starMat.uniforms.uTime.value = timeSec;
    for (const entry of this.continentEntries) {
      entry.plateMat.uniforms.uTime.value = timeSec;
      entry.coastMat.uniforms.uTime.value = timeSec;
    }
    for (const entry of this.countryEntries) {
      entry.plateMat.uniforms.uTime.value = timeSec;
      entry.coastMat.uniforms.uTime.value = timeSec;
    }
  }

  private clearDynamic(): void {
    while (this.dynamicGroup.children.length > 0) {
      this.dynamicGroup.remove(this.dynamicGroup.children[0]);
    }
    for (const d of this.dynamicDisposables) {
      d.dispose();
    }
    this.dynamicDisposables.length = 0;
    this.continentEntries = [];
    this.countryEntries = [];
  }

  public dispose(): void {
    this.clearDynamic();
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }
}
