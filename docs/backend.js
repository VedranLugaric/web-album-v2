import config from './config.js';
import * as server from './backend-server.js';
import * as supabase from './backend-supabase.js';

export default config.url ? supabase : server;
