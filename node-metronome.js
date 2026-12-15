// change process.cwd() to soundworks application root
process.chdir('');
console.log('node running in:', process.cwd());
// import the client source file
import('src/clients/metronome.js');
