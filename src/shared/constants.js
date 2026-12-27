(function (root) {
  'use strict';

  const STORAGE_KEYS = {
    SETTINGS: 'lsf_settings_v1',
    CACHE: 'lsf_salary_cache_v1',
    DISCOVERED_MODELS: 'lsf_discovered_models_v1'
  };

  const DEFAULT_SETTINGS = {
    apiKey: '',
    model: 'auto',
    enableWebSearch: true,
    autoEstimateDetail: true,
    autoEstimateCards: true,
    currencyPreference: 'auto',
    maxCardsPerPage: 10
  };

  const MESSAGE_TYPES = {
    ESTIMATE_SALARY: 'LSF_ESTIMATE_SALARY',
    GET_CACHED_SALARY: 'LSF_GET_CACHED_SALARY',
    GET_SETTINGS: 'LSF_GET_SETTINGS',
    SAVE_SETTINGS: 'LSF_SAVE_SETTINGS',
    TEST_API_KEY: 'LSF_TEST_API_KEY',
    LIST_MODELS: 'LSF_LIST_MODELS',
    CLEAR_CACHE: 'LSF_CLEAR_CACHE',
    GET_CACHE_STATS: 'LSF_GET_CACHE_STATS',
    OPEN_SETUP: 'LSF_OPEN_SETUP'
  };

  const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
  const MAX_CACHE_ENTRIES = 500;

  const exported = {
    STORAGE_KEYS,
    DEFAULT_SETTINGS,
    MESSAGE_TYPES,
    CACHE_TTL_MS,
    MAX_CACHE_ENTRIES
  };

  root.LSF = Object.assign(root.LSF || {}, { constants: exported });
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
