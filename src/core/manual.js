// Official manual (EN 350.G) rules shared by both UIs. Pure: no DOM.

export const MANUAL_PDF = 'documentation/NespressoExpertEN350G.pdf';
export const manualPdfUrl = (page) => `${MANUAL_PDF}#page=${page}`;

// A search looks in every section; without one, the chosen section filters.
export function isManualSectionShown(section, text, activeSection, query) {
  const needle = query.trim().toLowerCase();
  if (needle) return text.toLowerCase().includes(needle);
  return activeSection === 'all' || section === activeSection;
}
