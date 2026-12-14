import { checkNcbiConnectivity } from '../src/index.js';

const result = await checkNcbiConnectivity();
console.log('NCBI connectivity check:', result);

if (result.status === 'unavailable') {
  console.error(`NCBI request failed: ${result.error}`);
  process.exitCode = 1;
}
