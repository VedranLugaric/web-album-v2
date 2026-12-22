import config from './config.js';
import * as server from './backend-server.js?v=bfb23dcd';
import * as supabase from './backend-supabase.js?v=bfb23dcd';

export default config.url ? supabase : server;
