/**
 * Startup Lane Atlas & 3D Frontier Layer baseline taxonomy dataset (REQ-SLG-01).
 *
 * Counts:
 * - 8 Continents (broad technology/market industries)
 * - 24 Countries (3 specific verticals per Continent)
 * - 72 Cities (3 target niches per Country)
 * - 72 Roads (technical solution lanes intra-country, cross-country, and cross-continent)
 * - 24 Frontier Layer nodes (TRL 1-9 emerging capabilities)
 * - 48 Frontier Bridge edges (2 catalyst bridges per Frontier node)
 *
 * Pure module: zero Node built-ins, zero DOM usage, zero Three.js imports.
 */

import type {
  CityDef,
  ContinentDef,
  CountryDef,
  FrontierBridgeDef,
  FrontierNodeDef,
  MonthlyPoint,
  NodeQuerySpec,
  NodeRawSignals,
  RoadDef,
  RoadRawSignals,
  SignalProvenance,
  TaxonomyDataset,
} from './types.js';

export const TAXONOMY_VERSION = '2026.12.1';
export const BASELINE_GENERATED_AT = '2026-12-01T00:00:00.000Z';

function baselineProvenance(note = 'Curated baseline snapshot'): Record<string, SignalProvenance> {
  const entry: SignalProvenance = {
    source: 'baseline',
    status: 'baseline',
    fetchedAt: BASELINE_GENERATED_AT,
    note,
  };
  return {
    macro: entry,
    capital: entry,
    engineering: entry,
    attention: entry,
    research: entry,
  };
}

function buildMonthlySeries(
  seed: number,
  baseViews: number,
  monthlyGrowth: number,
  endYear = 2026,
  endMonth = 12,
  months = 18
): MonthlyPoint[] {
  const series: MonthlyPoint[] = [];
  let y = endYear;
  let m = endMonth - (months - 1);
  while (m <= 0) {
    m += 12;
    y -= 1;
  }
  for (let i = 0; i < months; i++) {
    const seasonal = 1 + 0.08 * Math.sin(((m + (seed % 7)) / 12) * Math.PI * 2);
    const wave = 1 + 0.03 * Math.cos(i * 1.1 + seed * 0.37);
    const growth = Math.pow(1 + monthlyGrowth, i);
    // Final entry (endYear/endMonth) is intentionally a partial current calendar month
    // so scoring.ts demonstrates excluding incomplete current-month Wikimedia data.
    const partialFactor = i === months - 1 ? 0.62 : 1;
    const value = Math.max(100, Math.round(baseViews * growth * seasonal * wave * partialFactor));
    const period = `${y}${String(m).padStart(2, '0')}`;
    series.push({ period, value });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return series;
}

interface RawSignalSeed {
  seed: number;
  wikiBase: number;
  wikiGrowth: number;
  trends: number;
  hn: number;
  tc: number;
  wb: number;
  secFormD: number;
  capitalFriction: number;
  ghRepos: number;
  ghStars: number;
  ghActive: number;
  npmWeekly: number;
  openAlex: number;
  arxiv90d: number;
  patents: number;
  crossref: number;
  hfHits: number;
  mitHits: number;
  labBreakthrough: number;
}

function makeNodeSignals(s: RawSignalSeed): NodeRawSignals {
  return {
    wikimediaMonthly: buildMonthlySeries(s.seed, s.wikiBase, s.wikiGrowth),
    googleTrendsScore: s.trends,
    hnMentions30d: s.hn,
    techCrunchMentions30d: s.tc,
    worldBankValue: s.wb,
    secFormDCount90d: s.secFormD,
    secCapitalFrictionIndex: s.capitalFriction,
    githubRepos: s.ghRepos,
    githubStarsTop10: s.ghStars,
    githubActiveRatio: s.ghActive,
    npmWeeklyDownloads: s.npmWeekly,
    openAlexWorksPerYear: s.openAlex,
    arxivPapers90d: s.arxiv90d,
    patentCount: s.patents,
    crossrefWorks: s.crossref,
    hfDailyPaperHits: s.hfHits,
    mitNewsHits: s.mitHits,
    labBreakthroughIndex: s.labBreakthrough,
    provenance: baselineProvenance(),
    updatedAt: BASELINE_GENERATED_AT,
  };
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0) % 10000;
}

type ContinentTuple = [
  id: string,
  name: string,
  shortName: string,
  color: string,
  accentColor: string,
  description: string,
  wbIndicator: string,
  wikiSlug: string,
  openAlex: string,
  arxiv: string,
  gh: string,
  secPhrase: string,
  demandProfile: number,
  supplyProfile: number,
  wbVal: number,
  capFriction: number,
];

const CONTINENT_TUPLES: ContinentTuple[] = [
  [
    'cont-ai',
    'Artificial Intelligence & Compute',
    'AI & Compute',
    '#38BDF8',
    '#7DD3FC',
    'Foundation models, autonomous agent stacks, inference runtimes, and custom AI silicon.',
    'GB.XPD.RSDV.GD.ZS',
    'Artificial_intelligence',
    'large language models inference',
    'cat:cs.AI+AND+all:inference',
    'llm inference',
    'artificial intelligence',
    96,
    64,
    3.52,
    68,
  ],
  [
    'cont-health',
    'Healthcare & Biotech',
    'Health & Bio',
    '#34D399',
    '#6EE7B7',
    'Computational therapeutics, clinical workflow automation, and precision diagnostics.',
    'SH.XPD.CHEX.GD.ZS',
    'Biotechnology',
    'computational drug discovery',
    'cat:q-bio.BM+AND+all:protein',
    'bioinformatics pipeline',
    'biotechnology',
    86,
    46,
    16.5,
    82,
  ],
  [
    'cont-energy',
    'Energy & Climate',
    'Energy & Climate',
    '#FBBF24',
    '#FDE68A',
    'Grid-scale storage, clean baseload generation, carbon capture, and industrial electrification.',
    'EG.FEC.RNEW.ZS',
    'Renewable_energy',
    'grid energy storage battery',
    'all:solid-state+AND+all:battery',
    'energy grid optimization',
    'clean energy',
    84,
    42,
    20.4,
    86,
  ],
  [
    'cont-fintech',
    'Fintech & Commerce',
    'Fintech',
    '#A78BFA',
    '#C4B5FD',
    'Real-time payment rails, autonomous treasury, underwriting risk, and compliance engines.',
    'FS.AST.PRVT.GD.ZS',
    'Financial_technology',
    'real-time payment settlement',
    'cat:q-fin.RM+AND+all:payments',
    'payments ledger',
    'financial technology',
    76,
    66,
    192.4,
    70,
  ],
  [
    'cont-robotics',
    'Industrial & Robotics',
    'Robotics',
    '#FB7185',
    '#FDA4AF',
    'Embodied AI, autonomous logistics, precision dexterity, and adaptive manufacturing cells.',
    'NV.IND.MANF.ZS',
    'Robotics',
    'embodied robotics manipulation',
    'cat:cs.RO+AND+all:manipulation',
    'robotics control ros2',
    'robotics',
    82,
    44,
    10.8,
    79,
  ],
  [
    'cont-devtools',
    'Developer Tools & Cloud',
    'DevTools & Cloud',
    '#22D3EE',
    '#67E8F9',
    'Serverless sandboxes, telemetry fabrics, data lakes, and automated software delivery.',
    'IT.NET.USER.ZS',
    'Cloud_computing',
    'distributed tracing cloud native',
    'cat:cs.SE+AND+all:automated+testing',
    'opentelemetry sdk',
    'cloud software',
    79,
    74,
    93.1,
    44,
  ],
  [
    'cont-security',
    'Cybersecurity & Trust',
    'Security & Trust',
    '#F97316',
    '#FDBA74',
    'Machine identity, AI runtime defense, zero-knowledge privacy, and post-quantum cryptography.',
    'TX.VAL.TECH.MF.ZS',
    'Computer_security',
    'zero trust security cryptography',
    'cat:cs.CR+AND+all:post-quantum',
    'zero trust identity',
    'cybersecurity',
    88,
    52,
    19.6,
    62,
  ],
  [
    'cont-spatial',
    'Spatial & Connectivity',
    'Spatial & Comms',
    '#E879F9',
    '#F0ABFC',
    'LEO satellite connectivity, edge compute networks, 3D reconstruction, and earth observation.',
    'NY.GDP.MKTP.KD.ZG',
    'Spatial_computing',
    'neural radiance fields satellite',
    'cat:cs.CV+AND+all:gaussian+splatting',
    'gaussian splatting',
    'satellite network',
    74,
    48,
    2.8,
    76,
  ],
];

const CONTINENTS: ContinentDef[] = CONTINENT_TUPLES.map(
  (
    [
      id,
      name,
      shortName,
      color,
      accentColor,
      description,
      wbIndicator,
      wikiSlug,
      openAlex,
      arxiv,
      gh,
      secPhrase,
      demand,
      supply,
      wbVal,
      capFriction,
    ],
    idx
  ) => {
    const seed = hashSeed(id);
    return {
      id,
      kind: 'continent',
      name,
      shortName,
      description,
      color,
      accentColor,
      regionIndex: idx,
      queries: {
        worldBankIndicator: wbIndicator,
        wikimediaArticle: wikiSlug,
        openAlexQuery: openAlex,
        arxivQuery: arxiv,
        githubQuery: gh,
        secEdgarPhrase: secPhrase,
        hnAlgoliaQuery: shortName,
        techCrunchKeywords: [shortName.toLowerCase().split(' ')[0]],
        googleTrendsKeyword: name.split(' ')[0],
        googlePatentsQuery: openAlex,
        crossrefQuery: openAlex,
        hfPapersKeyword: shortName.toLowerCase().split(' ')[0],
        mitNewsKeywords: [shortName.toLowerCase().split(' ')[0]],
      },
      baselineSignals: makeNodeSignals({
        seed,
        wikiBase: 48000 + demand * 1800,
        wikiGrowth: 0.015 + (demand - 70) * 0.0012,
        trends: Math.round(demand * 0.92),
        hn: Math.round(demand * 4.2),
        tc: Math.round(demand * 0.55),
        wb: wbVal,
        secFormD: Math.round(demand * 1.4),
        capitalFriction: capFriction,
        ghRepos: Math.round(supply * 280),
        ghStars: Math.round(supply * 4200),
        ghActive: Number((0.42 + supply * 0.004).toFixed(2)),
        npmWeekly: Math.round(supply * 35000),
        openAlex: Math.round(demand * 48),
        arxiv90d: Math.round(demand * 5.2),
        patents: Math.round(supply * 45 + demand * 12),
        crossref: Math.round(demand * 68),
        hfHits: idx === 0 ? 42 : idx === 4 || idx === 7 ? 14 : 6,
        mitHits: Math.round(4 + (demand - 70) * 0.2),
        labBreakthrough: Math.round(48 + idx * 4.5),
      }),
    };
  }
);

const CONTINENT_BY_ID = new Map(CONTINENTS.map((c) => [c.id, c]));

type CountryTuple = [
  id: string,
  continentId: string,
  name: string,
  shortName: string,
  description: string,
  wikiSlug: string,
  ghQuery: string,
  openAlex: string,
  demandAdj: number,
  supplyAdj: number,
];

const COUNTRY_TUPLES: CountryTuple[] = [
  // AI & Compute
  ['ctry-foundation-models', 'cont-ai', 'Foundation Models', 'Foundation', 'Pretraining, post-training alignment, multimodal reasoning, and eval suites.', 'Foundation_model', 'llm fine-tuning', 'foundation model alignment', 8, 6],
  ['ctry-agent-systems', 'cont-ai', 'Agent Systems', 'Agents', 'Tool-use orchestration, memory layers, sandboxes, and agent observability.', 'Intelligent_agent', 'ai agent framework', 'autonomous llm agents', 14, -10],
  ['ctry-ai-silicon', 'cont-ai', 'AI Silicon & Inference', 'AI Silicon', 'Kernel compilers, quantization runtimes, memory fabrics, and custom accelerators.', 'Graphics_processing_unit', 'llm quantization kernel', 'neural network accelerator', 11, -14],
  // Healthcare & Biotech
  ['ctry-drug-discovery', 'cont-health', 'AI Drug Discovery', 'Drug Discovery', 'Generative chemistry, structure prediction, and virtual target screening.', 'Drug_discovery', 'molecular docking ml', 'generative drug discovery', 9, -8],
  ['ctry-clinical-ops', 'cont-health', 'Clinical Ops & Care', 'Clinical Ops', 'Prior auth automation, ambient scribes, and trial recruitment pipelines.', 'Electronic_health_record', 'fhir healthcare api', 'clinical workflow automation', 6, -4],
  ['ctry-diagnostics-omics', 'cont-health', 'Diagnostics & Multi-Omics', 'Diagnostics', 'Spatial biology, liquid biopsy pipelines, and pathology foundation models.', 'Genomics', 'genomics pipeline', 'computational pathology diagnostics', 4, -9],
  // Energy & Climate
  ['ctry-grid-storage', 'cont-energy', 'Grid & Storage', 'Grid & Storage', 'Long-duration batteries, VPP orchestration, and transformer telemetry.', 'Grid_energy_storage', 'battery management grid', 'grid scale energy storage', 8, -11],
  ['ctry-clean-generation', 'cont-energy', 'Clean Generation', 'Clean Gen', 'Next-gen geothermal, SMR nuclear licensing, and solar perovskite yield.', 'Nuclear_power', 'solar forecasting', 'small modular reactor geothermal', 7, -15],
  ['ctry-carbon-materials', 'cont-energy', 'Carbon & Materials', 'Carbon & Mat', 'Direct air capture, low-carbon cement, and inverse materials discovery.', 'Carbon_capture_and_storage', 'materials informatics', 'direct air capture sorbent', 2, -13],
  // Fintech & Commerce
  ['ctry-payments-rails', 'cont-fintech', 'Payments & Settlement', 'Payments', 'Instant cross-border clearing, stablecoin corridors, and programmable payouts.', 'Payment_system', 'payment gateway iso20022', 'instant cross border payments', 4, 8],
  ['ctry-autonomous-finance', 'cont-fintech', 'Autonomous Finance', 'Auto Finance', 'ERP reconciliation agents, cash forecasting, and automated tax filing.', 'Financial_modeling', 'accounting automation ledger', 'automated financial close', 6, -3],
  ['ctry-risk-compliance', 'cont-fintech', 'Risk & Compliance', 'Risk & RegTech', 'KYC/AML graph screening, real-time fraud scoring, and continuous audit.', 'Regulatory_technology', 'fraud detection graph', 'anti money laundering ml', 5, -1],
  // Industrial & Robotics
  ['ctry-embodied-robotics', 'cont-robotics', 'Embodied Robotics', 'Embodied AI', 'VLA robot policies, simulation-to-real transfer, and fleet orchestration.', 'Humanoid_robot', 'vision language action', 'sim to real robot learning', 12, -13],
  ['ctry-autonomous-mobility', 'cont-robotics', 'Autonomous Mobility', 'Mobility', 'Warehouse AMRs, drone corridors, and sensor-fusion perception stacks.', 'Autonomous_car', 'autonomous driving lidar', 'sensor fusion autonomy', 3, -5],
  ['ctry-smart-manufacturing', 'cont-robotics', 'Smart Manufacturing', 'Manufacturing', 'Closed-loop CNC inspection, digital twins, and adaptive assembly cells.', 'Industry_4.0', 'digital twin manufacturing', 'predictive maintenance industrial', 5, -7],
  // Developer Tools & Cloud
  ['ctry-cloud-runtime', 'cont-devtools', 'Cloud & Edge Runtimes', 'Runtimes', 'MicroVM sandboxes, WebAssembly isolates, and GPU scheduling fabrics.', 'Serverless_computing', 'firecracker microvm sandbox', 'serverless webassembly isolation', 7, 4],
  ['ctry-data-infra', 'cont-devtools', 'Data & Retrieval Infra', 'Data Infra', 'Vector/hybrid search, columnar lakes, streaming CDC, and eval stores.', 'Vector_database', 'vector database rust', 'hybrid retrieval streaming analytics', 9, 9],
  ['ctry-software-delivery', 'cont-devtools', 'Software Delivery & QA', 'Delivery & QA', 'AI coding workflows, deterministic replay testing, and CI cost control.', 'Continuous_integration', 'playwright trace runner', 'automated code verification', 10, 6],
  // Cybersecurity & Trust
  ['ctry-identity-access', 'cont-security', 'Identity & Access', 'Identity', 'Non-human workload IAM, passkeys, and ephemeral secret brokering.', 'Identity_management', 'webauthn passkey server', 'workload identity zero trust', 8, -2],
  ['ctry-ai-sec-defense', 'cont-security', 'AI Defense & Safety', 'AI Defense', 'Prompt-injection firewalls, red-teaming suites, and model watermarking.', 'AI_safety', 'llm firewall guardrail', 'adversarial prompt defense', 13, -12],
  ['ctry-privacy-crypto', 'cont-security', 'Privacy & Cryptography', 'Privacy Crypto', 'Zero-knowledge verification, confidential enclaves, and FHE toolchains.', 'Zero-knowledge_proof', 'zero knowledge prover', 'confidential computing attestation', 7, -11],
  // Spatial & Connectivity
  ['ctry-edge-networks', 'cont-spatial', 'Edge & Telco Networks', 'Edge Networks', '5G private cores, mesh routing, and low-latency CDN compute.', 'Edge_computing', 'quic mesh network', 'software defined edge network', 2, 1],
  ['ctry-spatial-computing', 'cont-spatial', 'Spatial & 3D Capture', 'Spatial 3D', 'Real-time 3D scene capture, CAD-to-XR pipelines, and WebGPU engines.', 'Augmented_reality', 'webgpu 3d engine', '3d reconstruction spatial computing', 6, -4],
  ['ctry-space-earth-obs', 'cont-spatial', 'Space & Earth Ops', 'Earth Ops', 'SAR imagery analytics, orbital traffic deconfliction, and LEO backhaul.', 'Earth_observation_satellite', 'satellite imagery segmentation', 'orbital debris earth observation', 5, -10],
];

const COUNTRIES: CountryDef[] = COUNTRY_TUPLES.map(
  ([id, continentId, name, shortName, description, wikiSlug, ghQuery, openAlex, demandAdj, supplyAdj]) => {
    const cont = CONTINENT_BY_ID.get(continentId)!;
    const baseDemand = Math.max(45, Math.min(98, 72 + demandAdj + (cont.regionIndex === 0 ? 12 : cont.regionIndex === 1 || cont.regionIndex === 2 ? 6 : 2)));
    const baseSupply = Math.max(20, Math.min(90, 52 + supplyAdj + (cont.regionIndex === 5 ? 16 : cont.regionIndex === 3 ? 10 : 0)));
    const seed = hashSeed(id);
    return {
      id,
      kind: 'country',
      continentId,
      name,
      shortName,
      description,
      color: cont.color,
      queries: {
        worldBankIndicator: cont.queries.worldBankIndicator,
        wikimediaArticle: wikiSlug,
        openAlexQuery: openAlex,
        githubQuery: ghQuery,
        secEdgarPhrase: shortName,
        hnAlgoliaQuery: shortName,
        arxivQuery: `all:${openAlex.split(' ').slice(0, 2).join('+AND+all:')}`,
        googlePatentsQuery: openAlex,
        crossrefQuery: openAlex,
        googleTrendsKeyword: shortName,
      },
      baselineSignals: makeNodeSignals({
        seed,
        wikiBase: 14000 + baseDemand * 620,
        wikiGrowth: 0.012 + Math.max(0, demandAdj) * 0.0022,
        trends: Math.round(baseDemand * 0.88),
        hn: Math.round(baseDemand * 2.1),
        tc: Math.round(baseDemand * 0.28),
        wb: cont.baselineSignals.worldBankValue,
        secFormD: Math.round(14 + baseDemand * 0.6),
        capitalFriction: cont.baselineSignals.secCapitalFrictionIndex,
        ghRepos: Math.round(baseSupply * 95),
        ghStars: Math.round(baseSupply * 1400),
        ghActive: Number((0.35 + baseSupply * 0.005).toFixed(2)),
        npmWeekly: Math.round(baseSupply * 14000),
        openAlex: Math.round(baseDemand * 16),
        arxiv90d: Math.round(baseDemand * 2.1),
        patents: Math.round(baseSupply * 19 + baseDemand * 6),
        crossref: Math.round(baseDemand * 22),
        hfHits: continentId === 'cont-ai' ? 16 : continentId === 'cont-robotics' ? 6 : 2,
        mitHits: Math.max(1, Math.round(demandAdj > 8 ? 5 : 2)),
        labBreakthrough: Math.max(25, Math.min(92, 48 + demandAdj * 2 - supplyAdj)),
      }),
    };
  }
);

const COUNTRY_BY_ID = new Map(COUNTRIES.map((c) => [c.id, c]));

type CityTuple = [
  id: string,
  countryId: string,
  name: string,
  shortName: string,
  description: string,
  wikiSlug: string,
  ghQuery: string,
  npmPkg: string | undefined,
  secPhrase: string,
  demand: number,
  supply: number,
  friction: number,
  arxivQ: string,
  tags: string[],
];

const CITY_TUPLES: CityTuple[] = [
  // ctry-foundation-models (3)
  ['city-long-context', 'ctry-foundation-models', 'Long-Context Reasoning', 'Long Context', 'Multi-million token memory retention without quadratic attention collapse.', 'Attention_(machine_learning)', 'long context attention', undefined, 'long context AI', 92, 48, 66, 'cat:cs.CL+AND+all:long+context', ['reasoning', 'memory']],
  ['city-multimodal-align', 'ctry-foundation-models', 'Multimodal Alignment', 'Multimodal', 'Unified text, vision, audio, and action tokenizers with grounded outputs.', 'Multimodal_learning', 'vision language model', '@huggingface/transformers', 'multimodal model', 89, 60, 62, 'cat:cs.CV+AND+all:multimodal', ['vision', 'audio']],
  ['city-eval-benchmarks', 'ctry-foundation-models', 'Model Eval Suites', 'Model Evals', 'Leak-proof behavioral benchmarks and adversarial capability grading.', 'Language_model', 'llm evaluation benchmark', 'vitest', 'AI evaluation', 84, 52, 38, 'cat:cs.CL+AND+all:benchmark', ['evals', 'safety']],
  // ctry-agent-systems (3)
  ['city-agent-ops', 'ctry-agent-systems', 'Agent Observability', 'Agent Ops', 'Trace replay, cost attribution, and deterministic tool-call audits.', 'Observability', 'llm observability trace', '@opentelemetry/api', 'agent observability', 95, 34, 42, 'cat:cs.SE+AND+all:agent+trace', ['agents', 'traces']],
  ['city-tool-sandboxes', 'ctry-agent-systems', 'Tool Execution Sandboxes', 'Sandboxes', 'Ephemeral microVM environments for safe autonomous code and browser runs.', 'Sandbox_(computer_security)', 'ai code sandbox', undefined, 'code sandbox', 93, 38, 55, 'cat:cs.CR+AND+all:sandbox+agent', ['agents', 'runtime']],
  ['city-durable-memory', 'ctry-agent-systems', 'Durable Agent Memory', 'Agent Memory', 'Graph-indexed episodic and procedural memory across long-horizon workflows.', 'Knowledge_graph', 'agent memory graph', '@langchain/core', 'AI memory', 90, 32, 46, 'cat:cs.AI+AND+all:episodic+memory', ['agents', 'memory']],
  // ctry-ai-silicon (3)
  ['city-inference-kernels', 'ctry-ai-silicon', 'Sparse Inference Kernels', 'Kernels', 'Sub-4-bit quantized kernels and fused attention ops across heterogeneous GPUs.', 'CUDA', 'triton kernel quantization', undefined, 'inference accelerator', 94, 36, 74, 'cat:cs.LG+AND+all:quantization+kernel', ['silicon', 'perf']],
  ['city-interconnect-fab', 'ctry-ai-silicon', 'Cluster Interconnect Fabric', 'Interconnect', 'Low-latency optical and RDMA fabrics defeating memory-bandwidth walls.', 'NVLink', 'rdma gpu interconnect', undefined, 'optical interconnect', 91, 24, 88, 'cat:cs.AR+AND+all:interconnect', ['hardware', 'bandwidth']],
  ['city-edge-npu', 'ctry-ai-silicon', 'Edge NPU Runtimes', 'Edge NPU', 'On-device compilation targeting mobile and embedded neural processors.', 'Neural_processing_unit', 'onnx runtime edge', 'onnxruntime-node', 'edge AI chip', 82, 46, 68, 'cat:cs.LG+AND+all:on-device', ['edge', 'inference']],
  // ctry-drug-discovery (3)
  ['city-binder-design', 'ctry-drug-discovery', 'De Novo Binder Design', 'Binder Design', 'Programmable antibody and miniprotein synthesis with high wet-lab hit rates.', 'Protein_design', 'protein design diffusion', undefined, 'protein design', 91, 28, 86, 'cat:q-bio.BM+AND+all:de+novo+protein', ['bio', 'wetlab']],
  ['city-admet-sim', 'ctry-drug-discovery', 'Toxicity & ADMET Sim', 'ADMET Sim', 'In-silico pharmacokinetics reducing late-stage clinical trial attrition.', 'ADME', 'admet prediction ml', undefined, 'computational chemistry', 85, 36, 78, 'cat:q-bio.QM+AND+all:ADMET', ['toxicity', 'pharma']],
  ['city-virtual-cells', 'ctry-drug-discovery', 'Virtual Cell Simulators', 'Virtual Cells', 'Multi-scale perturbation models predicting drug response in human tissue.', 'Systems_biology', 'single cell foundation model', undefined, 'virtual cell', 86, 22, 84, 'cat:q-bio.CB+AND+all:perturbation', ['biology', 'sim']],
  // ctry-clinical-ops (3)
  ['city-prior-auth', 'ctry-clinical-ops', 'Automated Prior Auth', 'Prior Auth', 'Evidence-backed payer authorization reducing multi-day care delays.', 'Prior_authorization', 'healthcare claims automation', undefined, 'prior authorization', 88, 38, 72, 'all:prior+authorization+AND+all:clinical', ['payer', 'workflow']],
  ['city-ambient-scribe', 'ctry-clinical-ops', 'Ambient Clinical Scribes', 'Ambient Scribe', 'Structured FHIR note generation grounded in live physician encounters.', 'Speech_recognition', 'clinical transcription llm', undefined, 'clinical documentation', 82, 62, 58, 'cat:cs.CL+AND+all:clinical+notes', ['voice', 'ehr']],
  ['city-trial-matching', 'ctry-clinical-ops', 'Clinical Trial Matching', 'Trial Match', 'Protocol eligibility extraction linking EHR cohorts to open oncology trials.', 'Clinical_trial', 'clinical trial matching', undefined, 'clinical trial', 83, 35, 76, 'all:clinical+trial+matching+AND+all:NLP', ['trials', 'oncology']],
  // ctry-diagnostics-omics (3)
  ['city-liquid-biopsy', 'ctry-diagnostics-omics', 'Liquid Biopsy AI', 'Liquid Biopsy', 'Ultra-sensitive ctDNA fragmentomics detecting early-stage malignancies.', 'Liquid_biopsy', 'ctdna sequencing', undefined, 'liquid biopsy', 84, 30, 88, 'cat:q-bio.GN+AND+all:liquid+biopsy', ['cancer', 'omics']],
  ['city-spatial-bio', 'ctry-diagnostics-omics', 'Spatial Transcriptomics', 'Spatial Omics', 'Single-cell spatial tissue atlases unlocking tumor microenvironment maps.', 'Spatial_transcriptomics', 'spatial transcriptomics python', undefined, 'spatial biology', 78, 32, 74, 'cat:q-bio.GN+AND+all:spatial+transcriptomics', ['tissue', 'omics']],
  ['city-digital-path', 'ctry-diagnostics-omics', 'Whole-Slide Pathology', 'Pathology AI', 'Gigapixel slide foundation models triaging biopsies with clinical calibration.', 'Digital_pathology', 'whole slide image mil', undefined, 'digital pathology', 79, 44, 72, 'cat:eess.IV+AND+all:pathology', ['imaging', 'diagnostics']],
  // ctry-grid-storage (3)
  ['city-interconnect-queue', 'ctry-grid-storage', 'Grid Interconnect Queues', 'Grid Queues', 'Automated power-flow studies unlocking gigawatts of stalled renewable projects.', 'Electrical_grid', 'power flow optimization', undefined, 'grid interconnection', 94, 22, 90, 'all:grid+interconnection+AND+all:power+flow', ['grid', 'permit']],
  ['city-long-duration', 'ctry-grid-storage', 'Long-Duration Storage', 'LDES Batteries', 'Multi-day iron-air, thermal, and solid-state storage displacing peaker plants.', 'Energy_storage', 'battery digital twin', undefined, 'energy storage', 89, 26, 86, 'all:long+duration+energy+storage', ['battery', 'grid']],
  ['city-vpp-dispatch', 'ctry-grid-storage', 'VPP Load Orchestration', 'VPP Dispatch', 'Sub-second coordination of DERs, EV chargers, and industrial heat pumps.', 'Virtual_power_plant', 'virtual power plant mqtt', undefined, 'virtual power plant', 84, 40, 68, 'all:virtual+power+plant+AND+all:control', ['der', 'energy']],
  // ctry-clean-generation (3)
  ['city-egs-geothermal', 'ctry-clean-generation', 'Enhanced Geothermal', 'Geothermal', 'Deep closed-loop drilling delivering 24/7 firm zero-carbon baseload power.', 'Enhanced_geothermal_system', 'geothermal reservoir model', undefined, 'geothermal energy', 82, 24, 88, 'all:enhanced+geothermal+system', ['baseload', 'heat']],
  ['city-smr-licensing', 'ctry-clean-generation', 'SMR Nuclear Deployment', 'SMR Nuclear', 'Factory-built modular reactor safety cases and digital instrumentation.', 'Small_modular_reactor', 'nuclear reactor simulation', undefined, 'modular reactor', 86, 18, 95, 'all:small+modular+reactor+AND+all:safety', ['nuclear', 'baseload']],
  ['city-perovskite-pv', 'ctry-clean-generation', 'Perovskite Tandem PV', 'Perovskite PV', 'High-efficiency tandem solar cells stabilizing moisture and UV degradation.', 'Perovskite_solar_cell', 'perovskite solar dataset', undefined, 'perovskite solar', 79, 34, 72, 'all:perovskite+solar+AND+all:stability', ['solar', 'materials']],
  // ctry-carbon-materials (3)
  ['city-dac-sorbents', 'ctry-carbon-materials', 'Low-Heat DAC Sorbents', 'DAC Sorbents', 'Electrochemical regeneration cutting energy intensity of carbon removal.', 'Direct_air_capture', 'carbon capture adsorbent', undefined, 'direct air capture', 76, 20, 88, 'all:direct+air+capture+AND+all:electrochemical', ['carbon', 'climate']],
  ['city-green-cement', 'ctry-carbon-materials', 'Low-Carbon Cement', 'Green Cement', 'Calcined clay and mineralized binders replacing high-emission clinker.', 'Carbon_footprint', 'sustainable concrete mix', undefined, 'low carbon cement', 74, 28, 82, 'all:low-carbon+cement+AND+all:mineralization', ['materials', 'infra']],
  ['city-materials-disc', 'ctry-carbon-materials', 'Inverse Crystal Design', 'Crystal AI', 'Graph diffusion discovering stable catalysts and solid electrolytes.', 'Materials_science', 'crystal graph neural network', undefined, 'materials discovery', 84, 30, 74, 'cat:cond-mat.mtrl-sci+AND+all:diffusion', ['crystals', 'ai']],
  // ctry-payments-rails (3)
  ['city-fx-corridors', 'ctry-payments-rails', 'Instant FX Corridors', 'FX Corridors', 'Programmable multi-currency settlement removing T+2 correspondent lag.', 'Foreign_exchange_market', 'cross border settlement', 'stripe', 'cross border payment', 79, 64, 70, 'cat:q-fin.GN+AND+all:settlement', ['fx', 'rails']],
  ['city-agentic-checkout', 'ctry-payments-rails', 'Agentic Commerce Rails', 'Agent Checkout', 'Scoped virtual mandates enabling autonomous software purchasing.', 'Digital_wallet', 'payment mandate token', 'zod', 'autonomous commerce', 85, 36, 62, 'cat:cs.CR+AND+all:delegated+payment', ['agents', 'payments']],
  ['city-b2b-rtp', 'ctry-payments-rails', 'B2B Real-Time Treasury', 'B2B RTP', 'API-native FedNow and SEPA Instant clearing with automatic remittance match.', 'Real-time_gross_settlement', 'iso20022 parser', undefined, 'real time payments', 76, 58, 66, 'all:ISO+20022+AND+all:treasury', ['rtp', 'b2b']],
  // ctry-autonomous-finance (3)
  ['city-continuous-close', 'ctry-autonomous-finance', 'Continuous Ledger Close', 'Auto Close', 'Deterministic anomaly checks reconciling ERP, bank, and invoice streams live.', 'Accounting_software', 'double entry ledger', 'drizzle-orm', 'automated accounting', 80, 56, 48, 'all:automated+accounting+AND+all:audit', ['erp', 'finance']],
  ['city-global-tax', 'ctry-autonomous-finance', 'Multi-Jurisdiction Tax', 'Global Tax', 'Real-time VAT, nexus, and withholding calculation graphs for SaaS/commerce.', 'Tax_compliance', 'sales tax engine', undefined, 'tax compliance', 78, 52, 64, 'all:tax+compliance+AND+all:automation', ['tax', 'compliance']],
  ['city-spend-forecast', 'ctry-autonomous-finance', 'Dynamic Cash Forecast', 'Cash Forecast', 'Scenario simulation linking pipeline telemetry to working-capital reserves.', 'Cash_flow', 'cash flow forecasting', 'duckdb', 'treasury software', 74, 62, 42, 'cat:q-fin.ST+AND+all:cash+flow', ['cfo', 'forecast']],
  // ctry-risk-compliance (3)
  ['city-aml-graphs', 'ctry-risk-compliance', 'AML Entity Resolution', 'AML Graphs', 'Cross-institutional graph analytics catching mule rings with low false positives.', 'Anti-money_laundering', 'entity resolution graph', 'pg', 'anti money laundering', 82, 46, 74, 'cat:cs.SI+AND+all:money+laundering', ['aml', 'graphs']],
  ['city-synthetic-fraud', 'ctry-risk-compliance', 'Deepfake Fraud Defense', 'Synthetic Fraud', 'Voice, video, and behavioral liveness defending onboarding pipelines.', 'Identity_theft', 'deepfake detection audio', undefined, 'fraud prevention', 88, 38, 60, 'cat:cs.SD+AND+all:deepfake+detection', ['fraud', 'voice']],
  ['city-evidence-audit', 'ctry-risk-compliance', 'Continuous SOC2/EU AI', 'Auto Audit', 'Automated policy-as-code proofs replacing static annual compliance checks.', 'Regulatory_compliance', 'policy as code opa', undefined, 'compliance automation', 81, 56, 52, 'all:compliance+as+code+AND+all:audit', ['grc', 'policy']],
  // ctry-embodied-robotics (3)
  ['city-dexterous-hands', 'ctry-embodied-robotics', 'Dexterous Manipulation', 'Dexterity', 'Visuo-tactile finger control grasping deformable parts in unstructured bins.', 'Robot_end_effector', 'tactile robotic grasping', undefined, 'dexterous robot', 91, 22, 82, 'cat:cs.RO+AND+all:tactile+grasping', ['hands', 'tactile']],
  ['city-vla-policies', 'ctry-embodied-robotics', 'VLA Foundation Policies', 'VLA Policies', 'Generalist robot action models trained across teleop and simulation logs.', 'Robot_learning', 'vision language action model', undefined, 'embodied AI', 93, 28, 76, 'cat:cs.RO+AND+all:vision-language-action', ['vla', 'policy']],
  ['city-sim2real-fleet', 'ctry-embodied-robotics', 'Sim-to-Real Physics', 'Sim2Real', 'Differentiable rigid/soft-body simulation closing real-world friction gaps.', 'Physics_engine', 'mujoco robot simulation', undefined, 'robot simulation', 85, 42, 64, 'cat:cs.RO+AND+all:sim-to-real', ['sim', 'physics']],
  // ctry-autonomous-mobility (3)
  ['city-yard-logistics', 'ctry-autonomous-mobility', 'Autonomous Yard Trucks', 'Yard Autonomy', 'Closed-lot trailer spotting running 24/7 under all-weather radar/lidar.', 'Automated_guided_vehicle', 'autonomous truck planning', undefined, 'autonomous logistics', 76, 44, 72, 'cat:cs.RO+AND+all:path+planning+warehouse', ['logistics', 'trucks']],
  ['city-drone-corridors', 'ctry-autonomous-mobility', 'BVLOS Drone Corridors', 'Drone Ops', 'UTM deconfliction and automated inspection fleets for energy and rail.', 'Unmanned_aerial_vehicle', 'px4 autopilot utm', undefined, 'autonomous drone', 74, 38, 84, 'cat:cs.RO+AND+all:UAV+BVLOS', ['drones', 'bvlos']],
  ['city-sensor-calib', 'ctry-autonomous-mobility', '4D Radar-Lidar Fusion', 'Sensor Fusion', 'Online multi-sensor calibration holding centimeter precision in fog and snow.', 'Lidar', 'lidar radar fusion', undefined, 'sensor fusion', 78, 48, 66, 'cat:cs.CV+AND+all:radar+lidar+fusion', ['sensors', 'perception']],
  // ctry-smart-manufacturing (3)
  ['city-inline-qa', 'ctry-smart-manufacturing', 'Inline Vision QA', 'Vision QA', 'Zero-defect optical inspection catching micron flaws at full conveyor speed.', 'Automated_optical_inspection', 'industrial anomaly detection', undefined, 'machine vision QA', 79, 54, 58, 'cat:cs.CV+AND+all:industrial+anomaly', ['qa', 'factory']],
  ['city-cnc-cam-ai', 'ctry-smart-manufacturing', 'Autonomous CAM/CNC', 'Auto CAM', 'Automated toolpath synthesis cutting quoting and setup time from days to minutes.', 'Computer-aided_manufacturing', 'gcode toolpath generator', undefined, 'autonomous manufacturing', 82, 34, 68, 'all:CNC+toolpath+AND+all:optimization', ['cnc', 'cad']],
  ['city-supply-twins', 'ctry-smart-manufacturing', 'Tier-N Supply Twins', 'Supply Twins', 'Real-time disruption simulation across multi-tier semiconductor and metal suppliers.', 'Digital_twin', 'supply chain graph', undefined, 'supply chain resilience', 81, 44, 60, 'all:supply+chain+digital+twin', ['supply', 'twins']],
  // ctry-cloud-runtime (3)
  ['city-microvm-gpu', 'ctry-cloud-runtime', 'Cold-Start GPU VMs', 'GPU Coldstart', 'Sub-second snapshotting cutting idle accelerator spend on bursty inference.', 'Virtual_machine', 'gpu snapshot microvm', undefined, 'GPU cloud', 88, 46, 56, 'cat:cs.DC+AND+all:serverless+GPU', ['gpu', 'serverless']],
  ['city-wasm-edge', 'ctry-cloud-runtime', 'WASM Plugin Isolates', 'WASM Isolates', 'Zero-trust multi-tenant extension sandboxes at native startup latency.', 'WebAssembly', 'wasmtime component model', 'esbuild', 'WebAssembly runtime', 74, 68, 36, 'cat:cs.PL+AND+all:WebAssembly+isolation', ['wasm', 'sandbox']],
  ['city-finops-sched', 'ctry-cloud-runtime', 'Autonomous FinOps Grid', 'FinOps Grid', 'Spot-capacity arbitrage and workload right-sizing across multi-cloud regions.', 'Cloud_cost_management', 'kubernetes cost optimizer', undefined, 'cloud cost', 78, 62, 34, 'cat:cs.DC+AND+all:cloud+scheduling', ['finops', 'k8s']],
  // ctry-data-infra (3)
  ['city-hybrid-retrieval', 'ctry-data-infra', 'Hybrid Vector Retrieval', 'Hybrid Search', 'BM25 + dense + graph reranking serving fresh billion-scale indices.', 'Information_retrieval', 'hybrid vector search', '@qdrant/js-client-rest', 'vector database', 87, 74, 40, 'cat:cs.IR+AND+all:hybrid+retrieval', ['search', 'rag']],
  ['city-stream-cdc', 'ctry-data-infra', 'Real-Time Lake CDC', 'Stream CDC', 'Zero-copy Iceberg/Parquet ingestion unifying transactional and OLAP workloads.', 'Apache_Iceberg', 'apache iceberg rust', '@clickhouse/client', 'streaming data', 81, 70, 44, 'cat:cs.DB+AND+all:columnar+streaming', ['lakehouse', 'cdc']],
  ['city-data-lineage', 'ctry-data-infra', 'AI Dataset Lineage', 'Data Lineage', 'Cryptographic provenance, PII redaction, and deduplication for training corpora.', 'Data_lineage', 'data lineage openlineage', undefined, 'data provenance', 83, 44, 54, 'cat:cs.DB+AND+all:dataset+provenance', ['lineage', 'pii']],
  // ctry-software-delivery (3)
  ['city-auto-remediation', 'ctry-software-delivery', 'Self-Healing CI/CD', 'Auto CI/CD', 'Automated root-cause triage, patch synthesis, and flake quarantine loops.', 'Software_testing', 'ci flake analyzer', 'playwright', 'developer automation', 85, 58, 32, 'cat:cs.SE+AND+all:automated+program+repair', ['ci', 'repair']],
  ['city-formal-specs', 'ctry-software-delivery', 'Executable Spec Proofs', 'Spec Proofs', 'LLM-assisted invariant proofs verifying critical protocol and financial code.', 'Formal_verification', 'lean4 automated proof', undefined, 'formal verification', 82, 26, 52, 'cat:cs.LO+AND+all:Lean+automated+theorem', ['formal', 'proofs']],
  ['city-replay-testing', 'ctry-software-delivery', 'Deterministic Replay QA', 'Replay QA', 'Time-travel execution recording network, clock, and UI state for bug reproduction.', 'Software_debugging', 'deterministic simulation testing', 'vite', 'software testing', 80, 50, 34, 'cat:cs.SE+AND+all:deterministic+replay', ['qa', 'replay']],
  // ctry-identity-access (3)
  ['city-agent-iam', 'ctry-identity-access', 'Non-Human Agent IAM', 'Agent IAM', 'Short-lived capability tokens and scoped delegation for autonomous software.', 'OAuth', 'oauth workload identity', 'jose', 'machine identity', 92, 34, 58, 'cat:cs.CR+AND+all:delegation+token', ['iam', 'agents']],
  ['city-passkey-mesh', 'ctry-identity-access', 'Phish-Proof Passkeys', 'Passkey Mesh', 'Hardware-bound FIDO2 enrollment replacing SMS and static session cookies.', 'WebAuthn', 'passkey fido2 server', '@simplewebauthn/server', 'passwordless auth', 76, 68, 42, 'cat:cs.CR+AND+all:WebAuthn+usability', ['auth', 'fido2']],
  ['city-secret-brokers', 'ctry-identity-access', 'Ephemeral Secret Mesh', 'Secret Mesh', 'Attested JIT credential injection across serverless and CI/CD pipelines.', 'Public_key_infrastructure', 'spiffe spire workload', undefined, 'secrets management', 78, 56, 46, 'cat:cs.CR+AND+all:SPIFFE+attestation', ['secrets', 'pki']],
  // ctry-ai-sec-defense (3)
  ['city-prompt-firewall', 'ctry-ai-sec-defense', 'Prompt Injection Shields', 'Prompt Shield', 'Runtime taint tracking isolating untrusted tool data from system instructions.', 'Prompt_injection', 'prompt injection defense', undefined, 'AI security', 94, 30, 56, 'cat:cs.CR+AND+all:prompt+injection', ['defense', 'llm']],
  ['city-redteam-auto', 'ctry-ai-sec-defense', 'Autonomous Red-Teaming', 'Auto Redteam', 'Continuous jailbreak, exfiltration, and privilege-escalation probing.', 'Penetration_test', 'ai red teaming', undefined, 'AI red team', 88, 36, 52, 'cat:cs.CR+AND+all:jailbreak+evaluation', ['redteam', 'eval']],
  ['city-content-prov', 'ctry-ai-sec-defense', 'Cryptographic Watermark', 'Provenance', 'C2PA-aligned signing and robust detection verifying synthetic media origin.', 'Content_Authenticity_Initiative', 'c2pa media provenance', undefined, 'media authenticity', 82, 42, 60, 'cat:cs.CR+AND+all:watermark+provenance', ['c2pa', 'media']],
  // ctry-privacy-crypto (3)
  ['city-pqc-migration', 'ctry-privacy-crypto', 'Post-Quantum Migration', 'PQC Migration', 'Automated cryptographic discovery and FIPS 203/204 hybrid TLS upgrades.', 'Post-quantum_cryptography', 'ml-kem post quantum tls', undefined, 'post quantum', 86, 40, 68, 'cat:cs.CR+AND+all:ML-KEM+Kyber', ['pqc', 'tls']],
  ['city-fhe-analytics', 'ctry-privacy-crypto', 'Encrypted Analytics FHE', 'FHE Compute', 'Computing joins and inference directly on ciphertext for regulated data.', 'Homomorphic_encryption', 'tfhe homomorphic encryption', undefined, 'homomorphic encryption', 80, 22, 78, 'cat:cs.CR+AND+all:fully+homomorphic', ['fhe', 'privacy']],
  ['city-tee-attest', 'ctry-privacy-crypto', 'Confidential Enclaves', 'TEE Attest', 'Verifiable GPU/CPU enclaves proving private model execution to clients.', 'Trusted_execution_environment', 'confidential computing sev', undefined, 'confidential compute', 83, 44, 62, 'cat:cs.CR+AND+all:confidential+GPU', ['tee', 'attest']],
  // ctry-edge-networks (3)
  ['city-quic-mesh', 'ctry-edge-networks', 'Low-Latency QUIC Mesh', 'QUIC Mesh', 'Multipath congestion-aware transport for real-time agents and media streams.', 'QUIC', 'quic multipath transport', 'ws', 'edge networking', 72, 60, 48, 'cat:cs.NI+AND+all:QUIC+multipath', ['quic', 'net']],
  ['city-private-5g', 'ctry-edge-networks', 'Private Industrial 5G', 'Private 5G', 'Deterministic low-jitter factory and port wireless backbones.', '5G', 'open5gs private core', undefined, 'private 5G', 70, 48, 76, 'cat:cs.NI+AND+all:private+5G', ['5g', 'industrial']],
  ['city-edge-cdn-ai', 'ctry-edge-networks', 'Edge KV & Inference POP', 'Edge POP', 'Geo-replicated state and micro-model routing under 30 ms global p95.', 'Content_delivery_network', 'distributed edge worker', 'hono', 'edge compute', 76, 66, 44, 'cat:cs.DC+AND+all:edge+inference', ['edge', 'cdn']],
  // ctry-spatial-computing (3)
  ['city-webgpu-atlases', 'ctry-spatial-computing', 'WebGPU Visual Engines', 'WebGPU Atlas', 'High-density browser 3D simulation, CAD review, and scientific visualization.', 'WebGPU', 'threejs webgpu shader', 'three', '3D visualization', 80, 62, 38, 'cat:cs.GR+AND+all:WebGPU+rendering', ['webgpu', '3d']],
  ['city-4d-capture', 'ctry-spatial-computing', '4D Gaussian Capture', '4D Capture', 'Photoreal dynamic scene reconstruction from commodity smartphone arrays.', 'Gaussian_splatting', 'gaussian splatting viewer', undefined, 'spatial capture', 84, 48, 52, 'cat:cs.CV+AND+all:4D+gaussian+splatting', ['splat', 'xr']],
  ['city-cad-xr', 'ctry-spatial-computing', 'Digital Twin XR Ops', 'XR Twins', 'Live collaborative inspection overlaying telemetry onto industrial CAD.', 'Virtual_reality', 'openxr digital twin', undefined, 'enterprise XR', 72, 46, 64, 'cat:cs.HC+AND+all:spatial+digital+twin', ['xr', 'cad']],
  // ctry-space-earth-obs (3)
  ['city-sar-analytics', 'ctry-space-earth-obs', 'All-Weather SAR Intel', 'SAR Intel', 'Synthetic aperture radar tracking ships, subsidence, and forest biomass.', 'Synthetic-aperture_radar', 'sar imagery ml', undefined, 'satellite analytics', 78, 34, 74, 'cat:eess.IV+AND+all:SAR+change+detection', ['sar', 'earth']],
  ['city-orbital-utm', 'ctry-space-earth-obs', 'Orbital Traffic Control', 'Orbital Ops', 'Conjunction prediction and autonomous maneuver planning in crowded LEO shells.', 'Space_debris', 'orbit propagation sgp4', undefined, 'space situational', 82, 26, 86, 'cat:astro-ph.EP+AND+all:space+debris', ['leo', 'space']],
  ['city-leo-backhaul', 'ctry-space-earth-obs', 'Direct-to-Cell Backhaul', 'LEO Direct', 'Optical inter-satellite links extending broadband to maritime and rural IoT.', 'Satellite_internet_constellation', 'optical intersatellite link', undefined, 'satellite internet', 84, 30, 90, 'cat:cs.NI+AND+all:LEO+satellite+routing', ['leo', 'telecom']],
];

const CITIES: CityDef[] = CITY_TUPLES.map(
  (
    [
      id,
      countryId,
      name,
      shortName,
      description,
      wikiSlug,
      ghQuery,
      npmPkg,
      secPhrase,
      demand,
      supply,
      friction,
      arxivQ,
      tags,
    ]
  ) => {
    const ctry = COUNTRY_BY_ID.get(countryId)!;
    const seed = hashSeed(id);
    return {
      id,
      kind: 'city',
      continentId: ctry.continentId,
      countryId,
      name,
      shortName,
      description,
      tags,
      queries: {
        worldBankIndicator: ctry.queries.worldBankIndicator,
        wikimediaArticle: wikiSlug,
        githubQuery: ghQuery,
        npmPackage: npmPkg,
        secEdgarPhrase: secPhrase,
        hnAlgoliaQuery: shortName,
        openAlexQuery: ghQuery,
        arxivQuery: arxivQ,
        googlePatentsQuery: `${name} system`,
        crossrefQuery: ghQuery,
        googleTrendsKeyword: shortName,
        hfPapersKeyword: tags[0],
        mitNewsKeywords: tags,
      },
      baselineSignals: makeNodeSignals({
        seed,
        wikiBase: 4200 + demand * 240,
        wikiGrowth: 0.008 + (demand - 70) * 0.0022,
        trends: Math.round(demand * 0.94),
        hn: Math.round(Math.max(4, (demand - 45) * 1.4)),
        tc: Math.round(Math.max(1, (demand - 62) * 0.45)),
        wb: ctry.baselineSignals.worldBankValue,
        secFormD: Math.round(Math.max(2, (demand - 40) * 0.9)),
        capitalFriction: friction,
        ghRepos: Math.round(supply * 55 + 120),
        ghStars: Math.round(supply * 950 + 1800),
        ghActive: Number((0.28 + supply * 0.0062).toFixed(2)),
        npmWeekly: npmPkg ? Math.round(supply * 28000 + 20000) : Math.round(supply * 600),
        openAlex: Math.round(demand * 8 + (100 - supply) * 2.5),
        arxiv90d: Math.round(demand * 0.9 + (100 - supply) * 0.35),
        patents: Math.round(supply * 12 + demand * 5),
        crossref: Math.round(demand * 11),
        hfHits: ctry.continentId === 'cont-ai' ? Math.round((demand - 75) * 0.6 + 4) : ctry.continentId === 'cont-robotics' ? 3 : 1,
        mitHits: demand > 88 ? 3 : demand > 80 ? 1 : 0,
        labBreakthrough: Math.max(20, Math.min(95, Math.round(demand * 0.5 + (100 - supply) * 0.45))),
      }),
    };
  }
);

const CITY_BY_ID = new Map(CITIES.map((c) => [c.id, c]));

type RoadTuple = [
  id: string,
  sourceId: string,
  targetId: string,
  name: string,
  techStack: string,
  npmPkg: string | undefined,
  traffic: number,
  growthPct: number,
  latencyRisk: number,
];

const ROAD_TUPLES: RoadTuple[] = [
  // AI intra & inter roads (10)
  ['road-mcp-gateway', 'city-durable-memory', 'city-agent-ops', 'MCP Trace Gateway', '@modelcontextprotocol/sdk + OTel', '@modelcontextprotocol/sdk', 8600, 34.5, 42],
  ['road-sandbox-exec', 'city-tool-sandboxes', 'city-agent-ops', 'Isolated Exec Pipeline', 'Firecracker + JSON-RPC', undefined, 7800, 29.2, 48],
  ['road-context-rag', 'city-hybrid-retrieval', 'city-long-context', 'Hybrid Context Bridge', 'BM25 + Qdrant + Rerank', '@qdrant/js-client-rest', 8900, 26.8, 38],
  ['road-eval-gate', 'city-eval-benchmarks', 'city-multimodal-align', 'Multimodal Eval Bus', 'Golden traces + Vitest', 'vitest', 6400, 19.4, 30],
  ['road-eval-agent-ops', 'city-eval-benchmarks', 'city-agent-ops', 'Live Eval Telemetry Loop', 'Golden sets + OTel spans', '@opentelemetry/api', 7300, 35.1, 34],
  ['road-multimodal-context', 'city-multimodal-align', 'city-long-context', 'Unified Token Window', 'Ring attention + Vision', undefined, 8100, 38.6, 52],
  ['road-quant-serve', 'city-inference-kernels', 'city-microvm-gpu', 'FP4 Serverless Serve', 'Triton + CUDA + Snapshot', undefined, 9100, 41.2, 62],
  ['road-optical-cluster', 'city-interconnect-fab', 'city-inference-kernels', 'RDMA Tensor Fabric', 'NCCL + Optical Links', undefined, 7200, 31.0, 74],
  ['road-edge-onnx', 'city-edge-npu', 'city-ambient-scribe', 'On-Device Whisper Lane', 'ONNX + CoreML/NNAPI', 'onnxruntime-node', 5400, 22.1, 36],
  ['road-agent-iam-pipe', 'city-agent-iam', 'city-tool-sandboxes', 'Scoped Agent Token Bus', 'OAuth 2.1 + DPoP + JOSE', 'jose', 6900, 38.4, 44],
  ['road-prompt-guard', 'city-prompt-firewall', 'city-agent-ops', 'Runtime Guardrail Tap', 'Taint flow + Policy proxy', undefined, 7100, 44.0, 46],
  ['road-vla-multimodal', 'city-multimodal-align', 'city-vla-policies', 'Vision-Action Backbone', 'Tokenized video + torque', undefined, 8200, 46.5, 58],
  // Healthcare & Bio roads (9)
  ['road-protein-admet', 'city-binder-design', 'city-admet-sim', 'In-Silico Hit Triage', 'Diffusion + GNN ADMET', undefined, 6200, 28.4, 56],
  ['road-virtual-binder', 'city-virtual-cells', 'city-binder-design', 'Target Perturbation Loop', 'Single-cell FM + Assay', undefined, 5100, 33.1, 66],
  ['road-fhir-prior-auth', 'city-ambient-scribe', 'city-prior-auth', 'FHIR Evidence Highway', 'HL7 FHIR R4 + LLM cite', undefined, 7400, 27.6, 52],
  ['road-ehr-trial', 'city-ambient-scribe', 'city-trial-matching', 'Cohort Extraction Lane', 'NLP eligibility + EHR', undefined, 6000, 21.3, 49],
  ['road-biopsy-path', 'city-liquid-biopsy', 'city-digital-path', 'Multi-Omic Slide Fusion', 'ctDNA + gigapixel MIL', undefined, 4800, 24.8, 64],
  ['road-spatial-target', 'city-spatial-bio', 'city-virtual-cells', 'Tissue Map Grounding', 'Spatial Omics + Graphs', undefined, 4400, 29.7, 62],
  ['road-fhe-clinical', 'city-fhe-analytics', 'city-trial-matching', 'Privacy-Safe Cohort Join', 'TFHE + Encrypted SQL', undefined, 4200, 35.2, 72],
  ['road-bio-lineage', 'city-data-lineage', 'city-liquid-biopsy', 'Lab Assay Provenance', 'OpenLineage + Checksums', undefined, 4600, 17.5, 38],
  ['road-path-trial', 'city-digital-path', 'city-trial-matching', 'Biomarker Trial Router', 'Whole-slide scoring API', undefined, 5200, 22.9, 54],
  ['road-admet-trial', 'city-admet-sim', 'city-trial-matching', 'PK-to-Protocol Bridge', 'In-silico dosing + trial arm', undefined, 5600, 26.4, 62],
  ['road-ai-virtual-cell', 'city-inference-kernels', 'city-virtual-cells', 'Bio-Foundation Compute', 'Sparse GPU kernels + scFM', undefined, 6300, 34.8, 56],
  // Energy & Climate roads (9)
  ['road-queue-ldes', 'city-interconnect-queue', 'city-long-duration', 'Queue-to-Storage Siting', 'Power-flow + Tariff sim', undefined, 6800, 31.4, 78],
  ['road-vpp-battery', 'city-vpp-dispatch', 'city-long-duration', 'DER Reserve Telemetry', 'MQTT + IEEE 2030.5', undefined, 5900, 25.0, 52],
  ['road-egs-queue', 'city-egs-geothermal', 'city-interconnect-queue', 'Firm Baseload Fastlane', 'Reservoir + Grid study', undefined, 4700, 27.2, 76],
  ['road-smr-twin', 'city-supply-twins', 'city-smr-licensing', 'Modular Reactor BOM', 'Digital twin + QA trace', undefined, 3900, 24.6, 82],
  ['road-pv-crystal', 'city-materials-disc', 'city-perovskite-pv', 'Perovskite Stability Loop', 'Graph diffusion + Lab', undefined, 4600, 26.8, 60],
  ['road-sorbent-crystal', 'city-materials-disc', 'city-dac-sorbents', 'Sorbent Discovery Lane', 'DFT + Active learning', undefined, 4100, 29.4, 68],
  ['road-cement-carbon', 'city-green-cement', 'city-dac-sorbents', 'Mineralization MRV Link', 'Sensors + Carbon ledger', undefined, 3800, 18.2, 64],
  ['road-grid-gpu', 'city-long-duration', 'city-microvm-gpu', 'Load-Shifting Compute', 'Carbon-aware scheduler', undefined, 6500, 37.8, 54],
  ['road-pv-vpp', 'city-perovskite-pv', 'city-vpp-dispatch', 'Forecast-Aware Dispatch', 'NWP + DER inverter API', undefined, 4900, 19.6, 46],
  // Fintech & Commerce roads (9)
  ['road-agent-mandate', 'city-agentic-checkout', 'city-fx-corridors', 'Programmable FX Rail', 'Zod schemas + Virtual PAN', 'zod', 7300, 36.2, 48],
  ['road-rtp-close', 'city-b2b-rtp', 'city-continuous-close', 'Live Remittance Pipe', 'ISO 20022 + Drizzle ORM', 'drizzle-orm', 6700, 22.4, 34],
  ['road-close-tax', 'city-continuous-close', 'city-global-tax', 'Real-Time Nexus Bus', 'Double-entry + Tax rules', undefined, 5800, 18.9, 42],
  ['road-close-cash', 'city-continuous-close', 'city-spend-forecast', 'Streaming GL Analytics', 'DuckDB + Arrow IPC', 'duckdb', 6100, 24.1, 30],
  ['road-aml-fx', 'city-aml-graphs', 'city-fx-corridors', 'Pre-Settlement Screening', 'PostgreSQL + Graph score', 'pg', 6800, 20.8, 50],
  ['road-fraud-checkout', 'city-synthetic-fraud', 'city-agentic-checkout', 'Liveness Mandate Gate', 'Voice/device attestation', undefined, 7000, 33.7, 46],
  ['road-audit-tax', 'city-evidence-audit', 'city-global-tax', 'Policy Proof Ledger', 'Signed controls + Filing', undefined, 5000, 19.2, 40],
  ['road-stripe-rtp', 'city-fx-corridors', 'city-b2b-rtp', 'Global Payout Bridge', 'Stripe API + Local RTP', 'stripe', 7900, 21.5, 36],
  ['road-agent-pay-iam', 'city-agent-iam', 'city-agentic-checkout', 'Delegated Spend Auth', 'Passkey + Signed mandate', '@simplewebauthn/server', 6400, 39.8, 44],
  // Robotics & Industrial roads (9)
  ['road-sim-vla', 'city-sim2real-fleet', 'city-vla-policies', 'Synthetic Rollout Pipe', 'MuJoCo + Domain random', undefined, 7600, 42.1, 52],
  ['road-vla-hands', 'city-vla-policies', 'city-dexterous-hands', 'Visuo-Tactile Control', 'Action chunks + Force', undefined, 6800, 45.4, 62],
  ['road-fusion-yard', 'city-sensor-calib', 'city-yard-logistics', 'All-Weather Nav Stack', '4D Radar + Lidar SLAM', undefined, 5600, 18.7, 54],
  ['road-fusion-drone', 'city-sensor-calib', 'city-drone-corridors', 'BVLOS Perception Link', 'VIO + Thermal fusion', undefined, 4900, 20.4, 66],
  ['road-qa-cnc', 'city-inline-qa', 'city-cnc-cam-ai', 'Closed-Loop Machining', 'Optical QA + Tool offset', undefined, 5800, 23.5, 48],
  ['road-cnc-twin', 'city-cnc-cam-ai', 'city-supply-twins', 'DFM Quote-to-Supply', 'CAD parse + Tier graph', undefined, 5200, 21.8, 52],
  ['road-5g-yard', 'city-private-5g', 'city-yard-logistics', 'Yard Fleet Telemetry', 'Private 5G + Teleop', undefined, 4800, 17.6, 56],
  ['road-xr-qa', 'city-cad-xr', 'city-inline-qa', 'AR Defect Overlay', 'OpenXR + Live defects', undefined, 4300, 22.0, 44],
  ['road-robot-eval', 'city-replay-testing', 'city-sim2real-fleet', 'Policy Regression Replay', 'Deterministic log replay', undefined, 5700, 27.9, 38],
  // DevTools & Cloud roads (9)
  ['road-wasm-finops', 'city-wasm-edge', 'city-finops-sched', 'Edge Offload Router', 'Wasmtime + Cost policy', 'esbuild', 6200, 19.8, 28],
  ['road-cdc-hybrid', 'city-stream-cdc', 'city-hybrid-retrieval', 'Zero-Lag Index Pipe', 'ClickHouse + CDC + Vec', '@clickhouse/client', 8400, 28.6, 36],
  ['road-lineage-rag', 'city-data-lineage', 'city-hybrid-retrieval', 'ACL-Safe Corpus Sync', 'PII scrub + Provenance', undefined, 6800, 26.1, 40],
  ['road-auto-replay', 'city-replay-testing', 'city-auto-remediation', 'Trace-to-PR Repair Loop', 'Playwright + AST patch', 'playwright', 7500, 32.8, 30],
  ['road-formal-ci', 'city-formal-specs', 'city-auto-remediation', 'Proof-Checked CI Gate', 'Lean 4 + Patch check', undefined, 5100, 36.5, 44],
  ['road-gpu-finops', 'city-microvm-gpu', 'city-finops-sched', 'Spot GPU Arbitrage', 'Snapshot + Multi-cloud', undefined, 7700, 30.2, 34],
  ['road-edge-wasm', 'city-edge-cdn-ai', 'city-wasm-edge', 'POP Isolate Fabric', 'Hono + WebAssembly', 'hono', 6900, 25.4, 26],
  ['road-audit-lineage', 'city-data-lineage', 'city-evidence-audit', 'Model Card Proof Pipe', 'Lineage + SOC2 export', undefined, 5600, 24.7, 38],
  ['road-eval-formal', 'city-formal-specs', 'city-eval-benchmarks', 'Verified Spec Evals', 'Invariant check + LLM', undefined, 4900, 31.3, 46],
  // Security & Trust roads (9)
  ['road-passkey-iam', 'city-passkey-mesh', 'city-agent-iam', 'Human-to-Agent Binding', 'FIDO2 + Delegated JWT', '@simplewebauthn/server', 6400, 28.0, 34],
  ['road-secret-sand', 'city-secret-brokers', 'city-tool-sandboxes', 'JIT Credential Inject', 'SPIFFE + MicroVM vault', undefined, 6000, 29.5, 42],
  ['road-redteam-shield', 'city-redteam-auto', 'city-prompt-firewall', 'Attack-to-Rule Flywheel', 'Auto jailbreak + WAF', undefined, 7200, 39.6, 38],
  ['road-prov-deepfake', 'city-content-prov', 'city-synthetic-fraud', 'C2PA Authenticity Gate', 'Signed manifest verify', undefined, 6100, 31.8, 44],
  ['road-pqc-secret', 'city-pqc-migration', 'city-secret-brokers', 'Hybrid ML-KEM Transit', 'TLS 1.3 + FIPS 203', undefined, 5900, 26.4, 52],
  ['road-tee-kernels', 'city-tee-attest', 'city-inference-kernels', 'Private GPU Execution', 'Attested H100 enclave', undefined, 6600, 34.1, 58],
  ['road-fhe-aml', 'city-fhe-analytics', 'city-aml-graphs', 'Blind Cross-Bank Graph', 'FHE + Entity scoring', undefined, 4400, 32.2, 70],
  ['road-pqc-quic', 'city-pqc-migration', 'city-quic-mesh', 'PQ-Safe Stream Tunnel', 'QUIC + Hybrid handshake', 'ws', 5300, 22.7, 46],
  ['road-tee-fhe', 'city-tee-attest', 'city-fhe-analytics', 'Hybrid Crypto Compute', 'Enclave + Ciphertext', undefined, 4700, 28.9, 60],
  // Spatial & Connectivity roads (8) -> total 72!
  ['road-quic-edge', 'city-quic-mesh', 'city-edge-cdn-ai', 'Multipath POP Ingress', 'QUIC + Anycast routing', undefined, 6300, 21.4, 30],
  ['road-leo-quic', 'city-leo-backhaul', 'city-quic-mesh', 'Orbital Handover Pipe', 'LEO ISL + Loss recovery', undefined, 5200, 29.8, 56],
  ['road-4d-webgpu', 'city-4d-capture', 'city-webgpu-atlases', 'Live Splat Streamer', 'Three.js + WebGPU tiles', 'three', 7400, 37.5, 34],
  ['road-xr-webgpu', 'city-webgpu-atlases', 'city-cad-xr', 'Browser Digital Twin', 'glTF + WebGPU compute', 'three', 6100, 24.3, 38],
  ['road-sar-supply', 'city-sar-analytics', 'city-supply-twins', 'Orbital Port Telemetry', 'SAR vessel + Graph sync', undefined, 5400, 23.1, 48],
  ['road-sar-orbital', 'city-orbital-utm', 'city-sar-analytics', 'Tasking & Downlink Loop', 'SGP4 + Optical burst', undefined, 4600, 26.5, 62],
  ['road-leo-drone', 'city-leo-backhaul', 'city-drone-corridors', 'Rural BVLOS Relay', 'Direct-to-cell + C2', undefined, 4300, 30.6, 58],
  ['road-5g-xr', 'city-private-5g', 'city-cad-xr', 'Low-Jitter Plant XR', '5G slice + Remote render', undefined, 4800, 19.7, 46],
];

const ROADS: RoadDef[] = ROAD_TUPLES.map(
  ([id, sourceId, targetId, name, techStack, npmPkg, traffic, growthPct, latencyRisk]) => {
    const src = CITY_BY_ID.get(sourceId)!;
    const dst = CITY_BY_ID.get(targetId)!;
    const isCrossCountry = src.countryId !== dst.countryId;
    const isCrossContinent = src.continentId !== dst.continentId;
    const queries: NodeQuerySpec = {
      githubQuery: name.toLowerCase(),
      npmPackage: npmPkg,
      hnAlgoliaQuery: name,
    };
    const signals: RoadRawSignals = {
      trafficVolume: traffic,
      githubRepos: Math.round(traffic * 0.25),
      githubStarsTop10: Math.round(traffic * 4.2),
      npmWeeklyDownloads: npmPkg ? Math.round(traffic * 140) : 0,
      hnMentions30d: Math.max(4, Math.round(traffic * 0.012)),
      growthPct30d: growthPct,
      latencyRisk,
      provenance: {
        traffic: {
          source: 'baseline',
          status: 'baseline',
          fetchedAt: BASELINE_GENERATED_AT,
          note: 'Baseline lane throughput index',
        },
      },
      updatedAt: BASELINE_GENERATED_AT,
    };
    return {
      id,
      kind: 'road',
      sourceId,
      targetId,
      name,
      techStack,
      description: `${techStack} connecting ${src.shortName} to ${dst.shortName}.`,
      isCrossCountry,
      isCrossContinent,
      queries,
      baselineSignals: signals,
    };
  }
);

type FrontierTuple = [
  id: string,
  name: string,
  shortName: string,
  primaryContinentId: string,
  targetDomain: string,
  baselineTrl: number,
  horizonYears: number,
  description: string,
  wikiSlug: string,
  arxivQ: string,
  patentQ: string,
  ghQuery: string,
  tags: string[],
  breakthrough: number,
  bridges: [
    [cityId: string, label: string, mechanism: string, strength: number, eta: number],
    [cityId: string, label: string, mechanism: string, strength: number, eta: number],
  ],
];

const FRONTIER_TUPLES: FrontierTuple[] = [
  // TRL 1 (1)
  [
    'front-room-temp-supercond',
    'Ambient Superconductors',
    'Ambient SC',
    'cont-energy',
    'Zero-loss power & compute',
    1,
    18,
    'Room-temperature ambient-pressure superconducting materials eliminating ohmic grid and chip losses.',
    'Room-temperature_superconductor',
    'cat:cond-mat.supr-con+AND+all:room-temperature',
    'room temperature superconductor material',
    'superconductor critical temperature',
    ['physics', 'materials'],
    74,
    [
      ['city-interconnect-queue', 'Lossless Grid Trunk', 'Eliminates transmission line heat bottlenecks', 0.58, 18],
      ['city-interconnect-fab', 'Zero-Ohm Chip Fabric', 'Collapses datacenter interconnect energy', 0.62, 16],
    ],
  ],
  // TRL 2 (1)
  [
    'front-organoid-compute',
    'Biological Organoid Compute',
    'Organoid AI',
    'cont-health',
    'Ultra-low-watt adaptive compute',
    2,
    14,
    'Cortical organoid wetware interfaced with microelectrode arrays for ultra-efficient learning.',
    'Organoid_intelligence',
    'all:organoid+AND+all:computing',
    'neural organoid computing interface',
    'organoid neural interface',
    ['biocompute', 'wetware'],
    68,
    [
      ['city-virtual-cells', 'Live Tissue Feedback', 'Bi-directional electrophysiology for drug response', 0.66, 12],
      ['city-edge-npu', 'Sub-Watt Adaptive Core', 'Orders-of-magnitude lower inference power envelope', 0.54, 15],
    ],
  ],
  // TRL 3 (2)
  [
    'front-fault-tol-qec',
    'Fault-Tolerant Quantum EC',
    'Fault-Tol QEC',
    'cont-security',
    'Logical qubits & quantum sim',
    3,
    9,
    'Below-threshold surface and LDPC quantum error correction scaling logical qubit lifetimes.',
    'Quantum_error_correction',
    'cat:quant-ph+AND+all:surface+code',
    'quantum error correction logical qubit',
    'quantum error correction ldpc',
    ['quantum', 'crypto'],
    86,
    [
      ['city-pqc-migration', 'Crypto Urgency Driver', 'Accelerates mandatory post-quantum TLS rollout', 0.88, 7],
      ['city-materials-disc', 'Exact Chemistry Solver', 'Simulates correlated catalyst electronic states', 0.79, 9],
    ],
  ],
  [
    'front-cell-reprogramming',
    'In-Vivo Cell Reprogramming',
    'Reprogramming',
    'cont-health',
    'Tissue regeneration',
    3,
    11,
    'Transient epigenetic factor delivery restoring aged or damaged cells without oncogenic drift.',
    'Cellular_reprogramming',
    'cat:q-bio.CB+AND+all:epigenetic+reprogramming',
    'in vivo cellular reprogramming therapy',
    'epigenetic aging clock',
    ['longevity', 'epigenetics'],
    76,
    [
      ['city-virtual-cells', 'Perturbation Blueprint', 'Maps safe Yamanaka factor dosage trajectories', 0.74, 9],
      ['city-binder-design', 'Targeted Delivery Capsid', 'Tissue-specific ligand engineering for safe entry', 0.69, 10],
    ],
  ],
  // TRL 4 (3)
  [
    'front-fusion-hts',
    'HTS Compact Fusion',
    'HTS Fusion',
    'cont-energy',
    'Firm zero-carbon baseload',
    4,
    8,
    'High-temperature superconducting magnets shrinking tokamak and stellarator reactor volumes.',
    'Fusion_power',
    'cat:physics.plasm-ph+AND+all:HTS+tokamak',
    'high temperature superconducting tokamak magnet',
    'plasma equilibrium simulation',
    ['fusion', 'energy'],
    84,
    [
      ['city-smr-licensing', 'Next-Gen Baseload Peer', 'Shares regulatory safety and tritium-handling playbooks', 0.72, 8],
      ['city-long-duration', 'Grid Firmness Relief', 'Lowers multi-day seasonal storage overbuild', 0.68, 9],
    ],
  ],
  [
    'front-optical-compute',
    'Analog Optical Compute',
    'Optical MatMul',
    'cont-ai',
    'Photonic tensor inference',
    4,
    6,
    'Coherent wave-interference processors executing matrix multiplies near the speed of light.',
    'Optical_computing',
    'cat:physics.optics+AND+all:photonic+neural+network',
    'optical matrix multiplication accelerator',
    'photonic neural network',
    ['photonics', 'silicon'],
    80,
    [
      ['city-inference-kernels', 'Photonic Kernel Target', 'Moves attention matmuls off thermal-limited copper', 0.82, 6],
      ['city-edge-npu', 'Thermal-Free Inference', 'Breaks watts-per-token ceiling at edge nodes', 0.63, 7],
    ],
  ],
  [
    'front-fhe-compute',
    'Hardware-Accelerated FHE',
    'FHE ASICs',
    'cont-security',
    'Zero-exposure cloud AI',
    4,
    5,
    'ASIC accelerators closing the 1000x latency penalty of fully homomorphic encrypted compute.',
    'Homomorphic_encryption',
    'cat:cs.CR+AND+all:FHE+hardware+accelerator',
    'homomorphic encryption hardware accelerator',
    'tfhe gpu accelerator',
    ['fhe', 'silicon'],
    83,
    [
      ['city-fhe-analytics', 'Realtime Ciphertext SQL', 'Brings encrypted analytics inside interactive SLA', 0.94, 4],
      ['city-aml-graphs', 'Encrypted Interbank Graph', 'Enables pooled fraud detection without data leakage', 0.78, 5],
    ],
  ],
  // TRL 5 (4)
  [
    'front-world-models',
    'Causal World Models',
    'World Models',
    'cont-ai',
    'Embodied & scientific sim',
    5,
    4,
    'Action-conditioned physics video models predicting counterfactual 3D state transitions.',
    'World_model',
    'cat:cs.AI+AND+all:world+model+video',
    'action conditioned video world model',
    'world model simulation',
    ['world-models', 'physics'],
    92,
    [
      ['city-sim2real-fleet', 'Learned Physics Engine', 'Replaces brittle hand-tuned rigid/soft-body models', 0.91, 3],
      ['city-long-context', 'Grounded State Memory', 'Anchors long-horizon reasoning in physical causality', 0.76, 4],
    ],
  ],
  [
    'front-bci-noninvasive',
    'High-BW Non-Invasive BCI',
    'Non-Inv BCI',
    'cont-spatial',
    'Neural input & neuro-care',
    5,
    6,
    'Optical/OPM-MEG brain-computer decoding achieving high text rates without cranial surgery.',
    'Brain–computer_interface',
    'cat:q-bio.NC+AND+all:brain+computer+decoding',
    'non-invasive brain computer interface optical',
    'eeg decoding transformer',
    ['bci', 'neural'],
    78,
    [
      ['city-cad-xr', 'Intent-Driven XR Control', 'Adds zero-friction cognitive selection to spatial UI', 0.67, 6],
      ['city-ambient-scribe', 'Assistive Speech Restore', 'Unlocks direct clinical communication for locked-in care', 0.71, 5],
    ],
  ],
  [
    'front-tactile-dexterity',
    'Visuo-Tactile Skin Fabrics',
    'Tactile Skin',
    'cont-robotics',
    'General manipulation',
    5,
    4,
    'High-resolution elastomeric touch skins giving robots force, slip, and texture proprioception.',
    'Tactile_sensor',
    'cat:cs.RO+AND+all:visuotactile+sensor',
    'optical tactile robotic skin sensor',
    'gelsight tactile sensor',
    ['tactile', 'robotics'],
    85,
    [
      ['city-dexterous-hands', 'Micro-Slip Reflex Loop', 'Solves fragile cable, fabric, and PCB assembly', 0.95, 3],
      ['city-vla-policies', 'Force-Grounded Tokens', 'Feeds contact dynamics directly into action policies', 0.84, 4],
    ],
  ],
  [
    'front-formal-verif-ai',
    'AI Theorem & Code Provers',
    'AI Provers',
    'cont-devtools',
    'Provably correct software',
    5,
    4,
    'Search-guided LLM provers automatically discharging Lean 4 and Coq specifications at scale.',
    'Automated_theorem_proving',
    'cat:cs.LO+AND+all:LLM+Lean+proof',
    'automated formal verification neural theorem prover',
    'lean4 tactic generator',
    ['formal', 'verification'],
    88,
    [
      ['city-formal-specs', 'Zero-Bug Synthesis Core', 'Turns spec drafts directly into machine-checked proofs', 0.96, 3],
      ['city-prompt-firewall', 'Provable Policy Isolation', 'Verifies non-interference in agent permission gates', 0.77, 4],
    ],
  ],
  // TRL 6 (5)
  [
    'front-solid-state-elec',
    'Solid-State Electrolytes',
    'Solid-State',
    'cont-energy',
    'High-density safe storage',
    6,
    4,
    'Sulfide and oxide solid electrolytes enabling 500 Wh/kg non-flammable batteries.',
    'Solid-state_battery',
    'all:solid-state+electrolyte+AND+all:dendrite',
    'solid state battery sulfide electrolyte',
    'battery electrolyte simulation',
    ['battery', 'ev'],
    84,
    [
      ['city-long-duration', 'Higher Energy Density', 'Cuts footprint and thermal risk in stationary packs', 0.86, 4],
      ['city-drone-corridors', 'Extended Flight Range', 'Doubles payload endurance for BVLOS inspection craft', 0.79, 4],
    ],
  ],
  [
    'front-denovo-protein',
    'De Novo Enzyme Foundries',
    'De Novo Bio',
    'cont-health',
    'Programmable catalysis',
    6,
    3,
    'Closed-loop generative protein pipelines producing bespoke industrial and clinical enzymes.',
    'Protein_engineering',
    'cat:q-bio.BM+AND+all:enzyme+design',
    'de novo protein enzyme synthesis',
    'rfdiffusion protein',
    ['biotech', 'proteins'],
    91,
    [
      ['city-binder-design', 'Higher Wet-Lab Hit Rate', 'Slashes screening iterations from months to weeks', 0.96, 2],
      ['city-dac-sorbents', 'Biocatalytic CO2 Capture', 'Carbonic-anhydrase enzymes lowering capture heat', 0.71, 4],
    ],
  ],
  [
    'front-direct-air-capture',
    'Electrochem Air Capture',
    'Electro DAC',
    'cont-energy',
    'Modular carbon removal',
    6,
    4,
    'pH-swing electrochemical modules eliminating 900 C calcination kilns for CO2 capture.',
    'Carbon_dioxide_removal',
    'all:electrochemical+carbon+capture+pH',
    'electrochemical direct air capture cell',
    'electrochemical co2 capture',
    ['climate', 'dac'],
    79,
    [
      ['city-dac-sorbents', 'Sub-1 MWh/tCO2 Target', 'Halves regeneration energy cost on ambient air', 0.92, 3],
      ['city-green-cement', 'On-Site CO2 Mineralizer', 'Feeds captured CO2 directly into concrete curing', 0.73, 4],
    ],
  ],
  [
    'front-zk-hardware',
    'ZK Proof Silicon Fabrics',
    'ZK Silicon',
    'cont-security',
    'Verifiable compute & audits',
    6,
    3,
    'Dedicated FPGA/ASIC provers making succinct proofs cheap enough for every API call.',
    'Zero-knowledge_proof',
    'cat:cs.CR+AND+all:zkVM+hardware',
    'zero knowledge proof ASIC prover',
    'zkvm riscv prover',
    ['zk', 'hardware'],
    82,
    [
      ['city-tee-attest', 'Verifiable ML Receipts', 'Proves inference used the committed weights without trust', 0.85, 3],
      ['city-evidence-audit', 'Cryptographic SOC2 Proof', 'Replaces manual screenshots with succinct audit proofs', 0.76, 4],
    ],
  ],
  [
    'front-general-humanoid',
    'General Humanoid Fleets',
    'Humanoids',
    'cont-robotics',
    'Brownfield factory labor',
    6,
    3,
    'Whole-body bipedal robots operating existing tools inside human-designed facilities.',
    'Humanoid_robot',
    'cat:cs.RO+AND+all:humanoid+locomotion+manipulation',
    'bipedal humanoid robot control actuator',
    'humanoid whole body control',
    ['humanoids', 'embodied'],
    89,
    [
      ['city-vla-policies', 'Fleet Skill Distillation', 'Aggregates millions of real-world manipulation episodes', 0.90, 3],
      ['city-yard-logistics', 'Unstructured Dock Tasks', 'Bridges pallet, trailer, and container edge work', 0.74, 4],
    ],
  ],
  // TRL 7 (4)
  [
    'front-photonic-interconnect',
    'Co-Packaged Photonics',
    'CPO Optics',
    'cont-ai',
    'Chip-to-chip optical I/O',
    7,
    2,
    'Silicon-photonics chiplets bonded beside XPUs cutting interconnect energy by >5x.',
    'Silicon_photonics',
    'cat:physics.optics+AND+all:co-packaged+optics',
    'co-packaged silicon photonics interconnect',
    'silicon photonics waveguide',
    ['photonics', 'clusters'],
    87,
    [
      ['city-interconnect-fab', 'Breaks Copper Wall', 'Scales coherent rack-to-rack memory pooling', 0.95, 2],
      ['city-microvm-gpu', 'Disaggregated Inference', 'Allows elastic KV-cache sharing across racks', 0.78, 3],
    ],
  ],
  [
    'front-mrna-oncology',
    'Personalized mRNA NeoAg',
    'mRNA Onco',
    'cont-health',
    'Individualized cancer care',
    7,
    3,
    'Tumor-specific mRNA vaccines manufactured rapidly from sequenced biopsy neoantigens.',
    'MRNA_vaccine',
    'all:personalized+mRNA+neoantigen+vaccine',
    'personalized mrna neoantigen cancer vaccine',
    'neoantigen prediction pipeline',
    ['mrna', 'oncology'],
    86,
    [
      ['city-liquid-biopsy', 'Companion Detection Loop', 'Monitors molecular residual disease after dosing', 0.84, 3],
      ['city-trial-matching', 'Rapid NeoAg Enrollment', 'Routes eligible resected patients into basket trials', 0.79, 2],
    ],
  ],
  [
    'front-programmable-money',
    'Programmable Settlement',
    'Prog Money',
    'cont-fintech',
    'Conditional 24/7 clearing',
    7,
    2,
    'Atomic tokenized liquidity and policy-checked payouts clearing globally in seconds.',
    'Central_bank_digital_currency',
    'cat:q-fin.GN+AND+all:atomic+settlement+tokenized',
    'programmable atomic settlement ledger',
    'iso20022 tokenized settlement',
    ['settlement', 'treasury'],
    76,
    [
      ['city-fx-corridors', 'Atomic Cross-Border FX', 'Removes pre-funded nostro/vostro liquidity traps', 0.88, 2],
      ['city-agentic-checkout', 'Escrowed Agent Payouts', 'Encodes refund and SLA rules inside the payment leg', 0.82, 2],
    ],
  ],
  [
    'front-self-healing-infra',
    'Autonomous Cloud Loops',
    'Auto Cloud',
    'cont-devtools',
    'Closed-loop SRE ops',
    7,
    2,
    'Causal fault graphs automatically rolling back, resizing, and patching incidents.',
    'Site_reliability_engineering',
    'cat:cs.SE+AND+all:root+cause+autonomous+cloud',
    'autonomous cloud incident remediation',
    'causal root cause tracing',
    ['sre', 'cloud'],
    81,
    [
      ['city-auto-remediation', 'Mean-Time-to-Fix <60s', 'Closes loop from anomaly alert to verified patch PR', 0.91, 2],
      ['city-finops-sched', 'Elastic SLA Arbitrage', 'Co-optimizes tail latency and compute spend live', 0.83, 2],
    ],
  ],
  // TRL 8 (3)
  [
    'front-leo-direct-cell',
    'LEO Direct-to-Device',
    'LEO D2D',
    'cont-spatial',
    'Planetary cellular mesh',
    8,
    2,
    'Phased-array orbital constellations linking unmodified handsets and IoT nodes globally.',
    'Satellite_internet_constellation',
    'cat:cs.NI+AND+all:direct-to-cell+LEO',
    'direct to device satellite phased array',
    'leo satellite handover',
    ['leo', 'telecom'],
    84,
    [
      ['city-leo-backhaul', 'Zero Dead-Zone Backhaul', 'Replaces terrestrial tower gaps across oceans and farms', 0.94, 1],
      ['city-sar-analytics', 'Instant Edge Tasking', 'Cuts Earth-observation downlink latency to minutes', 0.77, 2],
    ],
  ],
  [
    'front-gaussian-splat-rt',
    'Real-Time 4D Splats',
    '4D Splats',
    'cont-spatial',
    'Streaming spatial capture',
    8,
    1,
    'Compressed dynamic Gaussian representations rendering at 90+ FPS inside WebGPU.',
    'Gaussian_splatting',
    'cat:cs.GR+AND+all:compressed+gaussian+splatting',
    'real-time 4D gaussian splatting compression',
    '3d gaussian splatting webgpu',
    ['splats', 'webgpu'],
    88,
    [
      ['city-4d-capture', 'Streaming Asset Pipeline', 'Turns multi-cam video directly into editable 3D scenes', 0.95, 1],
      ['city-webgpu-atlases', 'Zero-Install Browser Twin', 'Renders photoreal digital twins natively on laptops', 0.87, 1],
    ],
  ],
  [
    'front-autonomous-lab',
    'Self-Driving Cloud Labs',
    'Auto Labs',
    'cont-health',
    '24/7 closed-loop assays',
    8,
    2,
    'Robotic liquid-handling pods executing hypothesis loops guided by active learning.',
    'Laboratory_automation',
    'all:self-driving+laboratory+active+learning',
    'autonomous robotic laboratory synthesis',
    'opentrons lab automation',
    ['automation', 'science'],
    85,
    [
      ['city-admet-sim', 'High-Throughput ADMET', 'Returns real toxicity curves to calibrate virtual models', 0.88, 2],
      ['city-perovskite-pv', 'Automated Thin-Film Runs', 'Accelerates solar formulation discovery by 10x', 0.79, 2],
    ],
  ],
  // TRL 9 (1)
  [
    'front-post-quantum-pqc',
    'FIPS 203/204 PQC Rollout',
    'NIST PQC',
    'cont-security',
    'Quantum-safe global TLS',
    9,
    1,
    'Standardized ML-KEM and ML-DSA hybrid cryptography deployed in production browsers and clouds.',
    'Post-quantum_cryptography',
    'cat:cs.CR+AND+all:FIPS+203+ML-KEM',
    'ML-KEM post quantum cryptography deployment',
    'ml-kem ml-dsa implementation',
    ['pqc', 'fips'],
    90,
    [
      ['city-pqc-migration', 'Production Hybrid TLS', 'Already live in browsers, CDNs, and OS key stores', 0.96, 1],
      ['city-passkey-mesh', 'PQ-Hardened Identity', 'Upgrades credential signing against harvest-now attacks', 0.78, 1],
    ],
  ],
];

const FRONTIER_NODES: FrontierNodeDef[] = FRONTIER_TUPLES.map(
  ([
    id,
    name,
    shortName,
    primaryContinentId,
    targetDomain,
    baselineTrl,
    horizonYears,
    description,
    wikiSlug,
    arxivQ,
    patentQ,
    ghQuery,
    tags,
    breakthrough,
  ]) => {
    const seed = hashSeed(id);
    // Higher baseline TRL corresponds to higher engineering/patent maturity
    const trlFactor = (baselineTrl - 1) / 8;
    return {
      id,
      kind: 'frontier',
      name,
      shortName,
      description,
      primaryContinentId,
      targetDomain,
      baselineTrl,
      horizonYears,
      tags,
      queries: {
        wikimediaArticle: wikiSlug,
        arxivQuery: arxivQ,
        googlePatentsQuery: patentQ,
        openAlexQuery: patentQ,
        crossrefQuery: patentQ,
        githubQuery: ghQuery,
        hnAlgoliaQuery: shortName,
        hfPapersKeyword: tags[0],
        mitNewsKeywords: tags,
        googleTrendsKeyword: shortName,
      },
      baselineSignals: makeNodeSignals({
        seed,
        wikiBase: 8500 + Math.round(breakthrough * 260),
        wikiGrowth: 0.018 + (1 - trlFactor) * 0.014,
        trends: Math.round(52 + breakthrough * 0.4),
        hn: Math.round(18 + breakthrough * 0.9),
        tc: Math.round(4 + trlFactor * 14),
        wb: 3.4,
        secFormD: Math.round(2 + trlFactor * 26),
        capitalFriction: Math.round(88 - trlFactor * 36),
        ghRepos: Math.round(35 + Math.pow(trlFactor, 1.8) * 3200),
        ghStars: Math.round(400 + Math.pow(trlFactor, 2.0) * 65000),
        ghActive: Number((0.22 + trlFactor * 0.62).toFixed(2)),
        npmWeekly: Math.round(Math.pow(trlFactor, 2.6) * 280000),
        openAlex: Math.round(180 + (1 - trlFactor * 0.3) * 1400),
        arxiv90d: Math.round(28 + (1 - trlFactor * 0.25) * 180),
        patents: Math.round(40 + Math.pow(trlFactor, 1.6) * 1800),
        crossref: Math.round(220 + breakthrough * 14),
        hfHits: primaryContinentId === 'cont-ai' || primaryContinentId === 'cont-robotics' ? 12 : 4,
        mitHits: Math.max(1, Math.round(breakthrough / 22)),
        labBreakthrough: breakthrough,
      }),
    };
  }
);

const FRONTIER_BRIDGES: FrontierBridgeDef[] = FRONTIER_TUPLES.flatMap(
  ([frontierId, , , , , , , , , , , , , , bridges]) =>
    bridges.map(([targetCityId, name, mechanism, catalystStrength, etaYears], idx) => ({
      id: `bridge-${frontierId}-${idx + 1}`,
      kind: 'frontier_bridge' as const,
      frontierId,
      targetCityId,
      name,
      mechanism,
      catalystStrength,
      etaYears,
    }))
);

export const STARTUP_LANE_TAXONOMY: TaxonomyDataset = {
  version: TAXONOMY_VERSION,
  generatedAt: BASELINE_GENERATED_AT,
  continents: CONTINENTS,
  countries: COUNTRIES,
  cities: CITIES,
  roads: ROADS,
  frontierNodes: FRONTIER_NODES,
  frontierBridges: FRONTIER_BRIDGES,
};

export function getTaxonomyCounts(dataset: TaxonomyDataset = STARTUP_LANE_TAXONOMY): {
  continents: number;
  countries: number;
  cities: number;
  roads: number;
  frontierNodes: number;
  frontierBridges: number;
} {
  return {
    continents: dataset.continents.length,
    countries: dataset.countries.length,
    cities: dataset.cities.length,
    roads: dataset.roads.length,
    frontierNodes: dataset.frontierNodes.length,
    frontierBridges: dataset.frontierBridges.length,
  };
}
