import { describe, expect, it } from 'vitest';
import {
  TOPIC_OPTIONS,
  classifyBillTopics,
  classifyNodeTopics,
  classifyTopics,
} from './topics.js';

describe('TOPIC_OPTIONS', () => {
  it('defines all 9 policy topics with labels and keywords', () => {
    const ids = TOPIC_OPTIONS.map((t) => t.id);
    expect(ids).toEqual([
      'economy-finance',
      'health-social',
      'environment-energy',
      'justice-safety',
      'foreign-defence',
      'infrastructure-transport',
      'indigenous-northern',
      'heritage-culture',
      'governance-parliament',
    ]);
    for (const option of TOPIC_OPTIONS) {
      expect(option.label.length).toBeGreaterThan(0);
      expect(option.keywords.length).toBeGreaterThan(0);
    }
  });
});

describe('classifyTopics', () => {
  it('returns empty array for empty or unrelated text', () => {
    expect(classifyTopics('')).toEqual([]);
    expect(classifyTopics('   ')).toEqual([]);
    expect(classifyTopics('xylophone zebra umbrella')).toEqual([]);
  });

  it('classifies multiple matching topics in canonical order', () => {
    const topics = classifyTopics(
      'An Act to amend the Income Tax Act (heat recovery tax credit for clean energy)'
    );
    expect(topics).toEqual(['economy-finance', 'environment-energy']);
  });

  it('matches word boundaries rather than arbitrary substrings', () => {
    expect(classifyTopics('airtight party start')).toEqual([]);
  });
});

describe('classifyNodeTopics', () => {
  it('classifies cabinet ministers by portfolio title', () => {
    expect(
      classifyNodeTopics({
        title: 'Minister of Finance and Intergovernmental Affairs',
        roleType: 'cabinet',
      })
    ).toEqual(['economy-finance', 'governance-parliament']);
  });

  it('ensures judiciary nodes receive justice-safety', () => {
    expect(
      classifyNodeTopics({
        title: 'Puisne Judge',
        roleType: 'judiciary',
      })
    ).toEqual(['justice-safety']);
  });

  it('classifies MPs and Senators under governance-parliament', () => {
    expect(
      classifyNodeTopics({
        title: 'Member of Parliament — Ottawa Centre',
        roleType: 'legislature_lower',
      })
    ).toEqual(['governance-parliament']);
  });
});

describe('classifyBillTopics', () => {
  it('classifies bills using title and summary', () => {
    expect(
      classifyBillTopics({
        title: 'Strong Borders Act',
        summary: 'An Act respecting certain measures relating to the security of the border',
        sponsorName: 'Hon. Gary Anandasangaree',
      })
    ).toEqual(['justice-safety']);
  });

  it('classifies Indigenous and Northern legislation', () => {
    expect(
      classifyBillTopics({
        title: 'First Nations Clean Water Act',
        summary: 'Drinking water and wastewater infrastructure on First Nations reserves',
      })
    ).toEqual(['environment-energy', 'infrastructure-transport', 'indigenous-northern']);
  });
});
