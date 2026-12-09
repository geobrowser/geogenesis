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

  it('reads older titles, "A vs. B on <claim>", which have no bar', () => {
    expect(
      debaterNamesFromTitle(
        'Yaniv Tal vs. Arturas Vil on AI agents from big companies escaping containment is a result of sloppy work'
      )
    ).toEqual(['yaniv tal', 'arturas vil']);
    expect(debaterNamesFromTitle('Catalin vs. CptMoh on Messi vs. Ronaldo | the debate')).toEqual([
      'catalin',
      'cptmoh',
    ]);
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
    'Catalin vs. CptMoh on AI will replace most jobs soon',
    'Adam Fischer vs. Preston Mantel on Open-source AI models should be restricted',
  ])('flags %s', title => {
    expect(featuresUnfeaturedDebater(title)).toBe(true);
  });

  it('leaves other debaters, and names that only contain a flagged one', () => {
    expect(featuresUnfeaturedDebater('Claim | Susan Winter vs. Dahmmy Hilfigger (@nsddahmmy)')).toBe(false);
    expect(featuresUnfeaturedDebater('Claim | Preston Smith vs. Captain Mohawk')).toBe(false);
    // A debater named in the claim text is not a debater of this debate.
    expect(featuresUnfeaturedDebater('Is CptMoh right? | Susan Winter vs. MJ')).toBe(false);
    expect(featuresUnfeaturedDebater('Susan Winter vs. MJ on Is CptMoh right vs. Yaniv Tal')).toBe(false);
  });
});
