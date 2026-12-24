const DOCS = "https://docs.legis.wisconsin.gov/document";

/**
 * The link shown beside a rule citation. A statute or administrative code section always links to its own page on
 * the Legislature's site, because a model can pair the right citation with the wrong page it read. Anything else
 * keeps its link only if the search really returned that page; otherwise there is no link.
 */
export function citationUrl(citation: string, url: string, retrieved: string[]): string {
  const code = citation.match(/\b(NR|ATCP|Trans|Tax|DHS|SPS|PSC)\s+(\d+\.\d+)/);
  if (code) return `${DOCS}/administrativecode/${code[1]}%20${code[2]}`;
  const statute = citation.match(/\bStat(?:s|utes?)?\b\D*(\d+\.\d+)/i);
  if (statute) return `${DOCS}/statutes/${statute[1]}`;
  return retrieved.includes(url) ? url : "";
}
