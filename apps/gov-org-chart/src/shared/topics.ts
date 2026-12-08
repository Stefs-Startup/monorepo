import type { BillItem, GovNode } from './types.js';

export type TopicId =
  | 'economy-finance'
  | 'health-social'
  | 'environment-energy'
  | 'justice-safety'
  | 'foreign-defence'
  | 'infrastructure-transport'
  | 'indigenous-northern'
  | 'heritage-culture'
  | 'governance-parliament';

export interface TopicOption {
  id: TopicId;
  label: string;
  keywords: string[];
}

export const TOPIC_OPTIONS: TopicOption[] = [
  {
    id: 'economy-finance',
    label: 'Economy & Finance',
    keywords: [
      'finance',
      'economy',
      'economic',
      'budget',
      'tax',
      'taxation',
      'income tax',
      'excise',
      'tariff',
      'trade',
      'commerce',
      'industry',
      'innovation',
      'business',
      'banking',
      'bank',
      'treasury',
      'fiscal',
      'procurement',
      'competition',
      'investment',
      'employment',
      'labour',
      'labor',
      'jobs',
      'wage',
      'agriculture',
      'agri-food',
      'small business',
      'export',
      'customs',
    ],
  },
  {
    id: 'health-social',
    label: 'Health & Social',
    keywords: [
      'health',
      'healthcare',
      'medical',
      'hospital',
      'pharmacare',
      'dental',
      'mental health',
      'disability',
      'pension',
      'retirement',
      'seniors',
      'child care',
      'childcare',
      'family',
      'families',
      'social',
      'welfare',
      'housing',
      'homelessness',
      'poverty',
      'veteran',
      'veterans',
      'drug',
      'opioid',
      'public health',
      'food',
    ],
  },
  {
    id: 'environment-energy',
    label: 'Environment & Energy',
    keywords: [
      'environment',
      'climate',
      'emission',
      'emissions',
      'carbon',
      'energy',
      'clean',
      'renewable',
      'oil',
      'gas',
      'pipeline',
      'nuclear',
      'fisheries',
      'oceans',
      'water',
      'forest',
      'forestry',
      'wildlife',
      'conservation',
      'park',
      'parks',
      'natural resources',
      'mining',
      'sustainability',
      'green',
      'heat recovery',
    ],
  },
  {
    id: 'justice-safety',
    label: 'Justice & Safety',
    keywords: [
      'justice',
      'court',
      'courts',
      'supreme court',
      'judge',
      'judicial',
      'attorney general',
      'criminal',
      'crime',
      'police',
      'policing',
      'rcmp',
      'public safety',
      'security',
      'border',
      'borders',
      'firearm',
      'firearms',
      'gun',
      'bail',
      'prison',
      'corrections',
      'privacy',
      'cyber',
      'cybersecurity',
      'fraud',
      'terror',
      'emergency',
      'rights',
      'charter',
    ],
  },
  {
    id: 'foreign-defence',
    label: 'Foreign & Defence',
    keywords: [
      'foreign',
      'global affairs',
      'international',
      'diplomacy',
      'diplomatic',
      'embassy',
      'defence',
      'defense',
      'military',
      'armed forces',
      'nato',
      'norad',
      'arctic sovereignty',
      'peacekeeping',
      'sanction',
      'sanctions',
      'development',
      'humanitarian',
      'immigration',
      'refugee',
      'citizenship',
      'passport',
      'treaty',
    ],
  },
  {
    id: 'infrastructure-transport',
    label: 'Infrastructure & Transport',
    keywords: [
      'infrastructure',
      'transport',
      'transportation',
      'transit',
      'rail',
      'railway',
      'railways',
      'aviation',
      'airport',
      'marine',
      'shipping',
      'port',
      'ports',
      'highway',
      'bridge',
      'broadband',
      'telecommunications',
      'telecom',
      'digital',
      'ai',
      'artificial intelligence',
      'space',
      'science',
      'research',
      'municipal',
      'communities',
    ],
  },
  {
    id: 'indigenous-northern',
    label: 'Indigenous & Northern',
    keywords: [
      'indigenous',
      'first nations',
      'inuit',
      'metis',
      'métis',
      'reconciliation',
      'crown-indigenous',
      'northern',
      'arctic',
      'territories',
      'nunavut',
      'yukon',
      'northwest territories',
      'reserve',
      'treaties',
      'undrip',
      'self-government',
    ],
  },
  {
    id: 'heritage-culture',
    label: 'Heritage & Culture',
    keywords: [
      'heritage',
      'culture',
      'cultural',
      'arts',
      'sport',
      'sports',
      'official languages',
      'french',
      'bilingual',
      'broadcasting',
      'media',
      'museum',
      'tourism',
      'national day',
      'commemoration',
      'identity',
      'multiculturalism',
    ],
  },
  {
    id: 'governance-parliament',
    label: 'Governance & Parliament',
    keywords: [
      'parliament',
      'parliamentary',
      'house of commons',
      'senate',
      'senator',
      'prime minister',
      'governor general',
      'crown',
      'monarch',
      'king',
      'election',
      'elections',
      'electoral',
      'democratic',
      'democracy',
      'ethics',
      'lobbying',
      'transparency',
      'access to information',
      'public service',
      'intergovernmental',
      'constitution',
      'constitutional',
      'standing order',
      'pro forma',
    ],
  },
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const COMPILED_TOPICS = TOPIC_OPTIONS.map((topic) => ({
  id: topic.id,
  patterns: topic.keywords.map(
    (kw) => new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i')
  ),
}));

export function classifyTopics(text: string): TopicId[] {
  const normalized = text.trim();
  if (!normalized) return [];

  const matched: TopicId[] = [];
  for (const topic of COMPILED_TOPICS) {
    if (topic.patterns.some((pattern) => pattern.test(normalized))) {
      matched.push(topic.id);
    }
  }
  return matched;
}

export function classifyNodeTopics(
  node: Pick<GovNode, 'title' | 'bio' | 'roleType'>
): TopicId[] {
  const text = [node.title, node.bio].filter(Boolean).join(' ');
  const topics = classifyTopics(text);

  if (node.roleType === 'judiciary' && !topics.includes('justice-safety')) {
    topics.push('justice-safety');
  }

  if (
    topics.length === 0 &&
    (node.roleType === 'head_of_state' ||
      node.roleType === 'executive' ||
      node.roleType === 'legislature_upper' ||
      node.roleType === 'legislature_lower')
  ) {
    topics.push('governance-parliament');
  }

  return topics;
}

export function classifyBillTopics(
  bill: Pick<BillItem, 'title' | 'summary' | 'sponsorName'>
): TopicId[] {
  const text = [bill.title, bill.summary].filter(Boolean).join(' ');
  return classifyTopics(text);
}
