// REQ-STUDIO-CLEAR-CLASS-COMPUTER: the start of the clearing program, bundled as dist/clearComputer.js. A file of its own,
// because the extension also imports clearComputerHelper.ts and must not carry a line that runs on load.
import { main } from './clearComputerHelper.ts';

if (process.argv[2] === '--clear-class-computer' && process.argv[3]) void main(process.argv[3]).catch(() => process.exit(3));
