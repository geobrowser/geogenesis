/** The source a new Explainer starts with: valid, with a links table that points at its own space. */
export function starterMarkdocSource({ title, spaceId }: { title: string; spaceId: string }): string {
  return `---
title: ${JSON.stringify(title)}
links:
  space: graph://space/${spaceId}
---

{% band "dark" %}
{% hero ${JSON.stringify(title)} eyebrow="Explainer" %}
**Say the answer in one line.** Then link what you mention, like the [space this lives in](@space).
{% /hero %}
{% /band %}

{% band %}
{% section "Start here" %}
Write prose with links: add an entry under \`links:\` above, then write \`[label](@name)\`.
{% /section %}
{% /band %}

{% band "muted" %}
{% references /%}
{% /band %}
`;
}
