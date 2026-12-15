import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// change process.cwd() to soundworks application root (this file's directory)
process.chdir(dirname(fileURLToPath(import.meta.url)));
console.log('node running in:', process.cwd());
// import the client source file
import('./src/clients/metronome.js');
