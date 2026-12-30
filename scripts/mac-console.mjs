// Optional source launcher for the web editor, without any native Cocoa hooks.
import {startMac} from '../macos/main.mjs';
process.umask(0o077);
const app=await startMac();
console.log('Isogrammer  '+app.origin+'/');
console.log('Keep this window open. Press Control+C to quit.');
app.command(process.argv.includes('--word')?'word':process.argv.includes('--review')?'panel':process.argv.includes('--academic')?'academic':'desk');
function quit() {
  app.close();
  process.exit(0);
}
process.once('SIGINT',quit);
process.once('SIGTERM',quit);
