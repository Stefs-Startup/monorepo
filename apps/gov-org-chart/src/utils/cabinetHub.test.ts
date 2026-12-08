import { describe, expect, it } from 'vitest';
import type { BillItem, GovChangeEvent, GovNode } from '../shared/types.js';
import {
  buildCabinetSpotlight,
  buildTopicSummaries,
  selectCabinetAgendaBills,
} from './cabinetHub.js';

const sampleNodes: GovNode[] = [
  {
    id: 'ca-pm',
    name: 'Mark Carney',
    title: 'Prime Minister',
    roleType: 'executive',
    parentId: null,
    tenure: { startDate: '2025-03-14', termBasis: 'Confidence of the House' },
    precedenceRank: 1,
    topics: ['economy-finance', 'foreign-defence'],
    billsSponsoredIds: ['bill-c2'],
  },
  {
    id: 'ca-fin',
    name: 'François-Philippe Champagne',
    title: 'Minister of Finance',
    roleType: 'cabinet',
    parentId: 'ca-pm',
    tenure: { startDate: '2025-05-13', termBasis: 'Pleasure of the Crown' },
    precedenceRank: 4,
    topics: ['economy-finance'],
    billsSponsoredIds: ['bill-c4'],
  },
  {
    id: 'ca-mp',
    name: 'Backbench MP',
    title: 'Member of Parliament',
    roleType: 'legislature_lower',
    parentId: 'ca-house',
    tenure: { startDate: '2025-04-28', termBasis: '5-year maximum term' },
    topics: ['economy-finance'],
  },
];

const sampleBills: BillItem[] = [
  {
    id: 'bill-c2',
    number: 'C-2',
    title: 'Strong Borders Act',
    billType: 'House Government Bill',
    status: 'At second reading',
    stage: 'Second reading',
    parliamentSession: '45-1',
    administration: '45th Parliament',
    isGovernmentBill: true,
    introducedDate: '2025-06-03',
    lastUpdated: '2025-06-10',
    officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/c-2',
    topics: ['justice-safety', 'foreign-defence'],
    popularityScore: 40,
  },
  {
    id: 'bill-c4',
    number: 'C-4',
    title: 'Middle Class Tax Cut Act',
    billType: 'House Government Bill',
    status: 'Royal Assent',
    stage: 'Royal Assent',
    parliamentSession: '45-1',
    administration: '45th Parliament',
    isGovernmentBill: true,
    enactedDate: '2025-06-20',
    introducedDate: '2025-05-27',
    lastUpdated: '2025-06-20',
    officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/c-4',
    topics: ['economy-finance'],
    popularityScore: 55,
  },
  {
    id: 'bill-c201',
    number: 'C-201',
    title: 'Private Member Finance Proposal',
    billType: "Private Member's Bill",
    status: 'At first reading',
    stage: 'First reading',
    parliamentSession: '45-1',
    administration: '45th Parliament',
    isGovernmentBill: false,
    introducedDate: '2025-06-01',
    lastUpdated: '2025-06-01',
    officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/c-201',
    topics: ['economy-finance'],
    popularityScore: 80,
  },
];

describe('cabinetHub helpers', () => {
  it('buildTopicSummaries counts government bills and ranks top cabinet ministers', () => {
    const summaries = buildTopicSummaries(sampleBills, sampleNodes);
    const econ = summaries.find((s) => s.id === 'economy-finance');
    expect(econ).toBeDefined();
    expect(econ?.governmentBills).toBe(1);
    expect(econ?.totalBills).toBe(2);
    expect(econ?.enactedBills).toBe(1);
    expect(econ?.activeMinisters.map((m) => m.id)).toEqual(['ca-pm', 'ca-fin']);
  });

  it('selectCabinetAgendaBills filters by scope, topic, search and sorts cabinet bills first', () => {
    const cabinetOnly = selectCabinetAgendaBills(sampleBills, {
      scope: 'cabinet',
      topicFilter: 'all',
      searchQuery: '',
    });
    expect(cabinetOnly.map((b) => b.number)).toEqual(['C-4', 'C-2']);

    const enactedOnly = selectCabinetAgendaBills(sampleBills, {
      scope: 'enacted',
      topicFilter: 'all',
      searchQuery: '',
    });
    expect(enactedOnly.map((b) => b.number)).toEqual(['C-4']);

    const allEcon = selectCabinetAgendaBills(sampleBills, {
      scope: 'all',
      topicFilter: 'economy-finance',
      searchQuery: '',
    });
    expect(allEcon.map((b) => b.number)).toEqual(['C-4', 'C-201']);

    const searched = selectCabinetAgendaBills(sampleBills, {
      scope: 'cabinet',
      topicFilter: 'all',
      searchQuery: 'borders',
    });
    expect(searched.map((b) => b.number)).toEqual(['C-2']);
  });

  it('buildCabinetSpotlight summarizes counts across bills, executive nodes, and changes', () => {
    const changes: GovChangeEvent[] = [
      {
        id: 'chg-1',
        countryCode: 'CA',
        eventType: 'BILL_ENACTED',
        entityId: 'bill-c4',
        entityName: 'C-4',
        summary: 'Enacted',
        detectedAt: '2025-06-20',
        severity: 'high',
      },
    ];
    expect(buildCabinetSpotlight(sampleBills, sampleNodes, changes)).toEqual({
      governmentBillsCount: 2,
      enactedGovernmentBillsCount: 1,
      privateBillsCount: 1,
      cabinetMembersCount: 2,
      recentChangesCount: 1,
    });
  });
});
