import base from './jest.config.js';

/** Tests avec une vraie base : lancés par « make test-integration ». */
export default { ...base, roots: ['<rootDir>/test/integration'], testPathIgnorePatterns: [] };
