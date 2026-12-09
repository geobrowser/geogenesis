import { describe, expect, it } from 'vitest';

import { debaterNamesFromTitle, featuresUnfeaturedDebater } from './unfeatured-debaters';

describe('debaterNamesFromTitle', () => {
  it('reads both names after the last " | ", without handles or "on …" suffixes', () => {
    expect(
      debaterNamesFromTitle(
        'AI will make people lonelier | Alexa Dominique (alexadominique.8) vs. CptMoh on AI girlfriends'
      )
    ).toEqual(['alexa dominique', 'cptmoh']);
    expect(debaterNamesFromTitle('A claim | with a bar | Susan Winter vs. MJ')).toEqual(['susan winter', 'mj']);
  });

  it('has no names for a title without the debater part', () => {
    expect(debaterNamesFromTitle('Just a debate name')).toEqual([]);
  });
});

describe('featuresUnfeaturedDebater', () => {
  it.each([
    'Claim | Alexa Dominique vs. CptMoh',
    'Claim | Deeney Abdulmuiz Anifowose vs. Nico Lagan',
    'Claim | Yaniv Tal on Generative AI is making culture less original vs. Dovile',
    'Claim | Preston Mantel vs. Scot Loyd',
  ])('flags %s', title => {
    expect(featuresUnfeaturedDebater(title)).toBe(true);
  });

  it('leaves other debaters, and names that only contain a flagged one', () => {
    expect(featuresUnfeaturedDebater('Claim | Susan Winter vs. Dahmmy Hilfigger (@nsddahmmy)')).toBe(false);
    expect(featuresUnfeaturedDebater('Claim | Preston Smith vs. Captain Mohawk')).toBe(false);
    // A debater named in the claim text is not a debater of this debate.
    expect(featuresUnfeaturedDebater('Is CptMoh right? | Susan Winter vs. MJ')).toBe(false);
  });
});
