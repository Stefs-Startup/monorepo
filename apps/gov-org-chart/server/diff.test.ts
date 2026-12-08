import { describe, expect, it } from 'vitest';
import type { BillItem, CountryGovernmentData, GovNode } from '../src/shared/types.js';
import { computeSnapshotDiff, deriveHistoricalBillEvents } from './diff.js';

function makeSnapshot(
  nodes: GovNode[],
  bills: BillItem[] = [],
  lastSyncedAt: string = '2026-11-26T00:00:00Z'
): CountryGovernmentData {
  return {
    countryCode: 'CA',
    countryName: 'Canada',
    lastSyncedAt,
    dataSources: [],
    nodes,
    bills,
    events: [],
    news: [],
  };
}

describe('computeSnapshotDiff', () => {
  it('detects all 7 ChangeEventType transitions between two snapshots', () => {
    const prevNodes: GovNode[] = [
      {
        id: 'ca-cabinet-1',
        name: 'Hon. Alice Minister',
        title: 'Minister of Health',
        roleType: 'cabinet',
        parentId: 'ca-pm-mark-carney',
        precedenceRank: 8,
        tenure: { startDate: '2025-03-14', termBasis: 'Cabinet' },
      },
      {
        id: 'ca-cabinet-2',
        name: 'Hon. Departing Minister',
        title: 'Minister of Transport',
        roleType: 'cabinet',
        parentId: 'ca-pm-mark-carney',
        precedenceRank: 12,
        tenure: { startDate: '2025-03-14', termBasis: 'Cabinet' },
      },
      {
        id: 'ca-caucus-liberal',
        name: 'Liberal Caucus',
        title: '173 seats',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
        seatCount: 173,
        powerRole: 'Governing Party · Majority (+4)',
        tenure: { startDate: '2025-04-28', termBasis: '5y' },
      },
      {
        id: 'ca-mp-99',
        name: 'Floor Crosser MP',
        title: 'MP',
        roleType: 'legislature_lower',
        parentId: 'ca-caucus-liberal',
        party: 'Liberal',
        tenure: { startDate: '2025-04-28', termBasis: '5y' },
      },
    ];

    const currNodes: GovNode[] = [
      {
        id: 'ca-cabinet-1',
        name: 'Hon. Alice Minister',
        title: 'Minister of Finance',
        roleType: 'cabinet',
        parentId: 'ca-pm-mark-carney',
        precedenceRank: 3,
        tenure: { startDate: '2025-03-14', termBasis: 'Cabinet' },
      },
      {
        id: 'ca-cabinet-3',
        name: 'Hon. New Minister',
        title: 'Minister of Health',
        roleType: 'cabinet',
        parentId: 'ca-pm-mark-carney',
        precedenceRank: 10,
        tenure: { startDate: '2026-11-27', termBasis: 'Cabinet' },
      },
      {
        id: 'ca-caucus-liberal',
        name: 'Liberal Caucus',
        title: '172 seats',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
        seatCount: 172,
        powerRole: 'Governing Party · Majority (+3)',
        tenure: { startDate: '2025-04-28', termBasis: '5y' },
      },
      {
        id: 'ca-mp-99',
        name: 'Floor Crosser MP',
        title: 'MP',
        roleType: 'legislature_lower',
        parentId: 'ca-caucus-conservative',
        party: 'Conservative',
        tenure: { startDate: '2025-04-28', termBasis: '5y' },
      },
    ];

    const prevBills: BillItem[] = [
      {
        id: 'b1',
        number: 'C-2',
        title: 'Border Security Act',
        status: 'Second reading',
        stage: 'Second reading',
        parliamentSession: '45-1',
        introducedDate: '2025-06-03',
        lastUpdated: '2026-11-20',
        officialUrl: 'https://parl.ca/c-2',
      },
      {
        id: 'b2',
        number: 'C-9',
        title: 'Combatting Hate Act',
        status: 'Third reading',
        stage: 'Third reading',
        parliamentSession: '45-1',
        introducedDate: '2025-09-19',
        lastUpdated: '2026-11-25',
        officialUrl: 'https://parl.ca/c-9',
      },
    ];

    const currBills: BillItem[] = [
      {
        ...prevBills[0],
        stage: 'Committee',
        status: 'Committee',
        lastUpdated: '2026-11-27',
        supporters: {
          backingSummary: 'Passed',
          latestVote: {
            voteNumber: 201,
            date: '2026-11-27',
            description: '2nd reading',
            result: 'Passed',
            yeaTotal: 190,
            nayTotal: 120,
            pairedTotal: 0,
            officialVoteUrl: 'https://openparliament.ca/votes/45-1/201/',
          },
        },
      },
      {
        ...prevBills[1],
        stage: 'Royal Assent',
        status: 'Royal Assent',
        enactedDate: '2026-11-27',
        lastUpdated: '2026-11-27',
      },
    ];

    const events = computeSnapshotDiff(
      makeSnapshot(prevNodes, prevBills, '2026-11-26T00:00:00Z'),
      makeSnapshot(currNodes, currBills, '2026-11-27T00:00:00Z'),
      '2026-11-27T12:00:00Z'
    );

    const types = new Set(events.map((e) => e.eventType));
    expect(types.has('CABINET_SHUFFLE')).toBe(true);
    expect(types.has('PRECEDENCE_SHIFT')).toBe(true);
    expect(types.has('CAUCUS_CHANGE')).toBe(true);
    expect(types.has('MAJORITY_MARGIN_SHIFT')).toBe(true);
    expect(types.has('BILL_STAGE_ADVANCED')).toBe(true);
    expect(types.has('VOTE_RECORDED')).toBe(true);
    expect(types.has('BILL_ENACTED')).toBe(true);
  });

  it('derives historical bill events sorted newest-first', () => {
    const bills: BillItem[] = [
      {
        id: 'b-old',
        number: 'C-5',
        title: 'Old Bill',
        status: 'Second reading',
        stage: 'Second reading',
        parliamentSession: '45-1',
        introducedDate: '2025-05-01',
        lastUpdated: '2025-06-01',
        officialUrl: 'https://parl.ca/c-5',
        milestones: [
          { label: 'House 1st Reading', date: '2025-05-01' },
          { label: 'House 2nd Reading', date: '2025-06-01' },
        ],
      },
      {
        id: 'b-new',
        number: 'C-9',
        title: 'New Enacted Bill',
        status: 'Royal Assent',
        stage: 'Royal Assent',
        parliamentSession: '45-1',
        introducedDate: '2025-09-19',
        enactedDate: '2026-06-18',
        lastUpdated: '2026-06-18',
        officialUrl: 'https://parl.ca/c-9',
      },
    ];

    const events = deriveHistoricalBillEvents('CA', bills, 10);
    expect(events).toHaveLength(2);
    expect(events[0].eventType).toBe('BILL_ENACTED');
    expect(events[1].eventType).toBe('BILL_STAGE_ADVANCED');
  });
});
