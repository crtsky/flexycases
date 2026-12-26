/**
 * Cross-module view state. The router owns reading/clearing it; editors set
 * the active autosave controller while they are mounted.
 */
export const session = {
  currentSaver: null,
};
