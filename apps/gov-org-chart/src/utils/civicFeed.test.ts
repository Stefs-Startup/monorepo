import { describe, expect, it } from 'vitest';
import type { BillItem } from '../shared/types.js';
import {
  buildCivicFeed,
  computeBillStageProgress,
  computeLobbyingWindow,
  extractAmendedStatutes,
  getInitials,
} from './civicFeed.js';

function makeBill(overrides: Partial<BillItem> & { id: string; number: string }): BillItem {
  return {
    title: `Bill ${overrides.number}`,
    status: 'At first reading in the House of Commons',
    stage: 'First reading',
    parliamentSession: '45-1',
    introducedDate: '2025-06-01',
    lastUpdated: '2025-06-10',
    officialUrl: `https://www.parl.ca/legisinfo/en/bill/45-1/${overrides.number.toLowerCase()}`,
    ...overrides,
  };
}

describe('civicFeed legal & lobbying helpers', () => {
  it('computeLobbyingWindow classifies committee, senate, debate, early, and enacted windows', () => {
    expect(
      computeLobbyingWindow(
        makeBill({
          id: '1',
          number: 'S-7',
          status: 'At consideration in committee in the Senate',
        })
      ).level
    ).toBe('committee');

    expect(
      computeLobbyingWindow(
        makeBill({
          id: '2',
          number: 'C-10',
          status: 'At second reading in the Senate',
        })
      ).level
    ).toBe('senate');

    expect(
      computeLobbyingWindow(
        makeBill({
          id: '3',
          number: 'C-2',
          status: 'At second reading in the House of Commons',
        })
      ).level
    ).toBe('debate');

    expect(
      computeLobbyingWindow(
        makeBill({
          id: '4',
          number: 'C-3',
          enactedDate: '2025-06-26',
          status: 'Royal assent received',
        })
      ).level
    ).toBe('enacted');

    expect(computeLobbyingWindow(makeBill({ id: '5', number: 'C-1' })).level).toBe('early');
  });

  it('extractAmendedStatutes extracts clean statute names and ignores generic Act phrases', () => {
    const s3 = makeBill({
      id: 's3',
      number: 'S-3',
      longTitle:
        'An Act to amend the Weights and Measures Act, the Electricity and Gas Inspection Act, the Weights and Measures Regulations and the Electricity and Gas Inspection Regulations',
    });
    expect(extractAmendedStatutes(s3)).toEqual([
      'Weights and Measures Act',
      'Electricity and Gas Inspection Act',
      'Weights and Measures Regulations',
      'Electricity and Gas Inspection Regulations',
    ]);

    const bail = makeBill({
      id: 'c14',
      number: 'C-14',
      longTitle: 'An Act to amend the Criminal Code (bail) and to make related amendments to certain Acts',
    });
    expect(extractAmendedStatutes(bail)).toEqual(['Criminal Code']);
  });

  it('computeBillStageProgress maps legislative stages accurately', () => {
    const committee = computeBillStageProgress(
      makeBill({
        id: '2',
        number: 'C-11',
        stage: 'Committee',
        status: 'At consideration in committee in the House of Commons',
      })
    );
    expect(committee.stepIndex).toBe(2);

    const enacted = computeBillStageProgress(
      makeBill({
        id: '3',
        number: 'C-4',
        enactedDate: '2025-06-20',
      })
    );
    expect(enacted.stepIndex).toBe(4);
    expect(enacted.isEnacted).toBe(true);
  });

  it('buildCivicFeed supports watchlist, committee window, unreadOnly, and deterministic rotation', () => {
    const bills: BillItem[] = [
      makeBill({
        id: 'b1',
        number: 'C-2',
        isGovernmentBill: true,
        topics: ['economy-finance'],
        popularityScore: 50,
      }),
      makeBill({
        id: 'b2',
        number: 'S-7',
        isGovernmentBill: true,
        status: 'At consideration in committee in the Senate',
        topics: ['economy-finance'],
        popularityScore: 45,
      }),
      makeBill({
        id: 'b3',
        number: 'C-14',
        isGovernmentBill: true,
        topics: ['justice-safety'],
        popularityScore: 40,
      }),
    ];

    const watchedOnly = buildCivicFeed(bills, {
      tab: 'watchlist',
      topicFilter: 'all',
      watchedTopics: new Set(['justice-safety']),
      searchQuery: '',
      followedIds: new Set(),
      reviewedIds: new Set(),
      unreadOnly: true,
      shuffleSeed: 0,
    });
    expect(watchedOnly.map((b) => b.id)).toEqual(['b3']);

    const committeeOnly = buildCivicFeed(bills, {
      tab: 'committee',
      topicFilter: 'all',
      watchedTopics: new Set(),
      searchQuery: '',
      followedIds: new Set(),
      reviewedIds: new Set(),
      unreadOnly: true,
      shuffleSeed: 0,
    });
    expect(committeeOnly.map((b) => b.id)).toEqual(['b2']);

    const unreadFiltered = buildCivicFeed(bills, {
      tab: 'all',
      topicFilter: 'all',
      watchedTopics: new Set(),
      searchQuery: '',
      followedIds: new Set(),
      reviewedIds: new Set(['b2', 'b1']),
      unreadOnly: true,
      shuffleSeed: 0,
    });
    expect(unreadFiltered.map((b) => b.id)).toEqual(['b3']);

    const rotated1 = buildCivicFeed(bills, {
      tab: 'watchlist',
      topicFilter: 'all',
      watchedTopics: new Set(),
      searchQuery: '',
      followedIds: new Set(),
      reviewedIds: new Set(),
      unreadOnly: false,
      shuffleSeed: 1,
    });
    const rotated2 = buildCivicFeed(bills, {
      tab: 'watchlist',
      topicFilter: 'all',
      watchedTopics: new Set(),
      searchQuery: '',
      followedIds: new Set(),
      reviewedIds: new Set(),
      unreadOnly: false,
      shuffleSeed: 2,
    });
    expect(rotated1.map((b) => b.id)).not.toEqual(rotated2.map((b) => b.id));
  });

  it('getInitials strips honorifics and extracts 1-2 uppercase initials', () => {
    expect(getInitials('Hon. François-Philippe Champagne')).toBe('FC');
    expect(getInitials('Right Hon. Mark Carney')).toBe('MC');
  });
});
